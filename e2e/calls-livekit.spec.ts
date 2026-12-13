import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, firefox, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createAppServer, type AppServer } from '../server/app';
import type { CallSnapshot } from '../src/calls';

const LIVEKIT_E2E_URL = process.env.LIVEKIT_E2E_URL || '';
const LIVEKIT_API_KEY = process.env.LIVEKIT_E2E_KEY || 'abax_local_key';
const LIVEKIT_API_SECRET = process.env.LIVEKIT_E2E_SECRET || 'abax_local_secret_dev_only_32_chars_minimum_length';

async function startAbaxServer(): Promise<{ srv: AppServer; base: string; tmp: string; hostToken: string }> {
  const tmp = mkdtempSync(path.join(tmpdir(), 'abax-lk-e2e-'));
  const srv = createAppServer({
    dbPath: ':memory:',
    assetsDir: path.join(tmp, 'assets'),
    jwtSecret: 'lk-e2e-jwt-secret',
    staticDir: path.join(__dirname, '..', 'dist'),
    callsEnabled: true,
    callsDevMode: false,
    callsAllowUsers: ['host-tester@abax.example'],
    livekitUrl: LIVEKIT_E2E_URL,
    livekitApiKey: LIVEKIT_API_KEY,
    livekitApiSecret: LIVEKIT_API_SECRET,
  });
  const base = (await srv.listen(0, '127.0.0.1')).url;
  const authRes = await fetch(`${base}/api/auth/anon`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceToken: 'host-tester-device-token-12345678901234567890' }),
  });
  const authJson = (await authRes.json()) as { token: string; user: { id: string } };
  srv.db.prepare('UPDATE users SET email = ? WHERE id = ?').run('host-tester@abax.example', authJson.user.id);
  return { srv, base, tmp, hostToken: authJson.token };
}

async function launchChromiumMediaContext(
  browser: Browser,
): Promise<{ ctx: BrowserContext; close: () => Promise<void> }> {
  // Если тест запущен без fake-media флагов на глобальном браузере, запускаем отдельный Chromium с синтетическими медиа
  const { chromium } = await import('@playwright/test');
  const ownBrowser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--allow-file-access-from-files'],
  });
  void browser;
  const ctx = await ownBrowser.newContext({
    viewport: { width: 1360, height: 860 },
    locale: 'ru-RU',
    permissions: ['microphone', 'camera', 'clipboard-read', 'clipboard-write'],
  });
  return {
    ctx,
    async close() {
      await ctx.close();
      await ownBrowser.close();
    },
  };
}

async function snapshotOf(page: Page): Promise<CallSnapshot> {
  return page.evaluate(() => {
    const api = (window as unknown as { __abaxCallsLab?: { getSnapshot: () => CallSnapshot } }).__abaxCallsLab;
    if (!api) throw new Error('__abaxCallsLab missing');
    return api.getSnapshot();
  });
}

test.describe('Реальный аудио/видеозвонок через Docker LiveKit', () => {
  test.skip(!LIVEKIT_E2E_URL, 'Требуется запущенный LiveKit (LIVEKIT_E2E_URL)');
  test.setTimeout(60_000);

  test('Chromium <-> Chromium: голос, камера без переподключения, аудиопроцессор, отчёт, сеть и выход', async ({
    browser,
  }) => {
    const { srv, base, tmp, hostToken } = await startAbaxServer();
    const hostMedia = await launchChromiumMediaContext(browser);
    const guestMedia = await launchChromiumMediaContext(browser);

    try {
      await hostMedia.ctx.addInitScript((tok) => {
        localStorage.setItem('doska.session', tok);
      }, hostToken);

      const hostPage = await hostMedia.ctx.newPage();
      const guestPage = await guestMedia.ctx.newPage();

      const errors: string[] = [];
      const cspErrors: string[] = [];
      hostPage.on('pageerror', (e) => errors.push(`host: ${String(e)}`));
      guestPage.on('pageerror', (e) => errors.push(`guest: ${String(e)}`));
      for (const [who, p] of [
        ['host', hostPage],
        ['guest', guestPage],
      ] as const) {
        await p.exposeFunction('reportCspViolation', (directive: string) => {
          cspErrors.push(who + ': ' + directive);
        });
        await p.addInitScript(() => {
          document.addEventListener('securitypolicyviolation', (event) => {
            const reporter = window as typeof window & { reportCspViolation: (directive: string) => void };
            reporter.reportCspViolation(event.effectiveDirective);
          });
        });
      }

      // Хост открывает стенд и создаёт комнату
      await hostPage.goto(`${base}/labs/calls/?name=${encodeURIComponent('Преподаватель')}`);
      await expect(hostPage.getByTestId('flag-badge')).toContainText('Feature Flag: ON');
      await expect(hostPage.getByTestId('create-room-btn')).toBeEnabled();
      await hostPage.getByTestId('create-room-btn').click();
      await expect(hostPage.getByTestId('join-url-input')).toBeVisible();

      const joinUrl = await hostPage.getByTestId('join-url-input').inputValue();
      expect(joinUrl).toContain('call=');
      expect(joinUrl).toContain('join=');

      // До нажатия кнопки подключения звонок в Idle
      expect((await snapshotOf(hostPage)).state).toBe('idle');
      expect((await snapshotOf(hostPage)).micEnabled).toBe(false);

      // Хост подключается с микрофоном
      await hostPage.getByTestId('join-with-mic-btn').click();
      await expect(hostPage.getByTestId('connection-state')).toContainText('Connected', { timeout: 15_000 });

      // Гость (без аккаунта и не в allowlist) открывает ссылку подключения
      const parsedJoin = new URL(joinUrl);
      const guestUrl = new URL(parsedJoin.pathname + parsedJoin.hash, base);
      guestUrl.searchParams.set('name', 'Ученик');
      await guestPage.goto(guestUrl.href);
      // Секрет join должен быть убран из адресной строки
      await expect.poll(() => guestPage.url()).not.toContain('join=');
      await guestPage.getByTestId('join-with-mic-btn').click();
      await expect(guestPage.getByTestId('connection-state')).toContainText('Connected', { timeout: 15_000 });

      // Оба видят двух участников и получают реальные RTP-пакеты аудио
      await expect.poll(async () => (await snapshotOf(hostPage)).participants.length, { timeout: 15_000 }).toBe(2);
      await expect.poll(async () => (await snapshotOf(guestPage)).participants.length, { timeout: 15_000 }).toBe(2);

      await expect
        .poll(
          async () => {
            await hostPage.evaluate(() =>
              (
                window as unknown as { __abaxCallsLab: { collectDiagnosticsNow: () => Promise<unknown> } }
              ).__abaxCallsLab.collectDiagnosticsNow(),
            );
            const snap = await snapshotOf(hostPage);
            return {
              codec: snap.diagnostics.audioCodec,
              hasTraffic: (snap.diagnostics.audioOutKbps ?? 0) > 0 && (snap.diagnostics.audioInKbps ?? 0) > 0,
            };
          },
          { timeout: 15_000 },
        )
        .toEqual({ codec: 'opus', hasTraffic: true });

      // Включение камеры посреди голосового звонка БЕЗ переподключения
      await hostPage.getByTestId('toggle-camera-btn').click();
      await guestPage.getByTestId('toggle-camera-btn').click();

      await expect
        .poll(
          async () => {
            await guestPage.evaluate(() =>
              (
                window as unknown as { __abaxCallsLab: { collectDiagnosticsNow: () => Promise<unknown> } }
              ).__abaxCallsLab.collectDiagnosticsNow(),
            );
            const snap = await snapshotOf(guestPage);
            return {
              reconnects: snap.reconnectCount,
              state: snap.state,
              inW: snap.diagnostics.inboundVideoWidth ?? 0,
              outW: snap.diagnostics.outboundVideoWidth ?? 0,
              videoTraffic: (snap.diagnostics.videoInKbps ?? 0) > 0 && (snap.diagnostics.videoOutKbps ?? 0) > 0,
            };
          },
          { timeout: 20_000 },
        )
        .toMatchObject({ reconnects: 0, state: 'connected', videoTraffic: true });

      await expect
        .poll(
          async () => {
            await guestPage.evaluate(() =>
              (
                window as unknown as { __abaxCallsLab: { collectDiagnosticsNow: () => Promise<unknown> } }
              ).__abaxCallsLab.collectDiagnosticsNow(),
            );
            const snap = await snapshotOf(guestPage);
            return (snap.diagnostics.inboundVideoWidth ?? 0) > 0 && (snap.diagnostics.outboundVideoWidth ?? 0) > 0;
          },
          { timeout: 15_000 },
        )
        .toBe(true);

      const guestActiveDiag = (await snapshotOf(guestPage)).diagnostics;
      console.log(
        'E2E_CALL_DIAGNOSTICS_CHROMIUM:',
        JSON.stringify({
          rttMs: guestActiveDiag.rttMs,
          packetLossPct: guestActiveDiag.packetLossPct,
          jitterMs: guestActiveDiag.jitterMs,
          audioInKbps: guestActiveDiag.audioInKbps,
          audioOutKbps: guestActiveDiag.audioOutKbps,
          videoInKbps: guestActiveDiag.videoInKbps,
          videoOutKbps: guestActiveDiag.videoOutKbps,
          outboundRes: `${guestActiveDiag.outboundVideoWidth}x${guestActiveDiag.outboundVideoHeight}@${guestActiveDiag.outboundVideoFps}`,
          inboundRes: `${guestActiveDiag.inboundVideoWidth}x${guestActiveDiag.inboundVideoHeight}@${guestActiveDiag.inboundVideoFps}`,
          audioCodec: guestActiveDiag.audioCodec,
          videoCodec: guestActiveDiag.videoCodec,
          icePair: guestActiveDiag.iceCandidatePairType,
        }),
      );

      // Сохраняем скриншоты стенда для отчёта только при явном запросе
      if (process.env.ABAX_SAVE_CALLS_SCREENSHOTS === '1') {
        const shotsDir = path.resolve(__dirname, '..', 'docs', 'screenshots');
        mkdirSync(shotsDir, { recursive: true });
        await hostPage.screenshot({ path: path.join(shotsDir, 'calls-labs-active.png') });
        await hostPage.getByTestId('diagnostics-grid').scrollIntoViewIfNeeded();
        await hostPage.screenshot({ path: path.join(shotsDir, 'calls-labs-diagnostics.png') });
      }

      // Смена аудиопроцессора без переподключения
      await hostPage.getByTestId('audio-processor-select').selectOption('rnnoise-wasm');
      await expect.poll(async () => (await snapshotOf(hostPage)).audioProcessorId).toBe('rnnoise-wasm');
      expect((await snapshotOf(hostPage)).reconnectCount).toBe(0);
      await hostPage.getByTestId('audio-processor-select').selectOption('raw');
      await expect.poll(async () => (await snapshotOf(hostPage)).audioProcessorId).toBe('raw');
      await hostPage.getByTestId('audio-processor-select').selectOption('standard');
      await expect.poll(async () => (await snapshotOf(hostPage)).audioProcessorId).toBe('standard');

      // Выключение камеры -> возврат в голосовой звонок
      await hostPage.getByTestId('toggle-camera-btn').click();
      await expect.poll(async () => (await snapshotOf(hostPage)).cameraEnabled).toBe(false);
      expect((await snapshotOf(hostPage)).micEnabled).toBe(true);
      expect((await snapshotOf(hostPage)).reconnectCount).toBe(0);

      // Экспорт обезличенного отчёта
      const reportJson = await hostPage.evaluate(() =>
        JSON.stringify(
          (window as unknown as { __abaxCallsLab: { exportReport: () => unknown } }).__abaxCallsLab.exportReport(),
        ),
      );
      expect(reportJson).toContain('"audioCodec":"opus"');
      expect(reportJson).not.toContain('127.0.0.1');
      expect(reportJson).not.toContain(LIVEKIT_API_SECRET);
      expect(reportJson).not.toContain(hostToken);
      expect(cspErrors).toEqual([]);

      // Потеря сети у гостя и автовосстановление
      await guestMedia.ctx.setOffline(true);
      await expect.poll(async () => (await snapshotOf(guestPage)).state, { timeout: 10_000 }).toBe('reconnecting');
      await guestMedia.ctx.setOffline(false);
      await expect.poll(async () => (await snapshotOf(guestPage)).state, { timeout: 20_000 }).toBe('connected');

      // Выход гостя и повторный вход
      await guestPage.getByTestId('leave-call-btn').click();
      await expect(guestPage.getByTestId('connection-state')).toContainText('Disconnected');
      await guestPage.getByTestId('join-with-mic-btn').click();
      await expect(guestPage.getByTestId('connection-state')).toContainText('Connected', { timeout: 15_000 });

      // Завершение комнаты хостом
      await hostPage.getByTestId('end-room-btn').click();
      await expect(hostPage.getByTestId('connection-state')).toContainText('Disconnected', { timeout: 10_000 });
      await expect(guestPage.getByTestId('connection-state')).toContainText('Disconnected', { timeout: 15_000 });

      expect(errors).toEqual([]);
    } finally {
      await guestMedia.close();
      await hostMedia.close();
      await srv.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('Chromium <-> Firefox: кроссбраузерный аудио- и видеозвонок через LiveKit', async ({ browser }) => {
    const { srv, base, tmp, hostToken } = await startAbaxServer();
    const hostMedia = await launchChromiumMediaContext(browser);
    const ffBrowser = await firefox.launch({
      firefoxUserPrefs: {
        'media.navigator.streams.fake': true,
        'media.navigator.permission.disabled': true,
        'media.peerconnection.ice.loopback': true,
        'media.peerconnection.ice.obfuscate_host_addresses': false,
        'media.peerconnection.ice.default_address_only': false,
      },
    });
    const ffCtx = await ffBrowser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' });

    try {
      await hostMedia.ctx.addInitScript((tok) => {
        localStorage.setItem('doska.session', tok);
      }, hostToken);
      const hostPage = await hostMedia.ctx.newPage();
      const ffPage = await ffCtx.newPage();

      await hostPage.goto(`${base}/labs/calls/?name=HostChromium`);
      await hostPage.getByTestId('create-room-btn').click();
      await expect(hostPage.getByTestId('join-url-input')).toBeVisible();
      const joinUrl = await hostPage.getByTestId('join-url-input').inputValue();
      await hostPage.getByTestId('join-with-mic-btn').click();
      await expect(hostPage.getByTestId('connection-state')).toContainText('Connected', { timeout: 15_000 });

      const parsed = new URL(joinUrl);
      const guestUrl = new URL(parsed.pathname + parsed.hash, base);
      guestUrl.searchParams.set('name', 'GuestFirefox');
      await ffPage.goto(guestUrl.href);
      await ffPage.getByTestId('join-with-mic-btn').click();
      await expect(ffPage.getByTestId('connection-state')).toContainText('Connected', { timeout: 15_000 });

      await hostPage.getByTestId('toggle-camera-btn').click();
      await ffPage.getByTestId('toggle-camera-btn').click();

      await expect.poll(async () => (await snapshotOf(ffPage)).participants.length, { timeout: 15_000 }).toBe(2);
      await expect
        .poll(
          async () => {
            await ffPage.evaluate(() =>
              (
                window as unknown as { __abaxCallsLab: { collectDiagnosticsNow: () => Promise<unknown> } }
              ).__abaxCallsLab.collectDiagnosticsNow(),
            );
            const snap = await snapshotOf(ffPage);
            return {
              audioCodec: snap.diagnostics.audioCodec,
              hasRemoteVideo: (snap.diagnostics.inboundVideoWidth ?? 0) > 0,
            };
          },
          { timeout: 20_000 },
        )
        .toEqual({ audioCodec: 'opus', hasRemoteVideo: true });

      await ffPage.getByTestId('leave-call-btn').click();
      await hostPage.getByTestId('end-room-btn').click();
    } finally {
      await ffCtx.close();
      await ffBrowser.close();
      await hostMedia.close();
      await srv.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
