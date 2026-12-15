import { test, expect, chromium, type Page } from '@playwright/test';
import { createAppServer } from '../server/app';
import { device, login, openAt, createInvite } from './night5-helpers';
import { Board, skipOnboarding } from './fixtures';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
test('Без API нет запросов звонков и кнопки', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/calls')) requests.push(r.url());
  });
  await skipOnboarding(page.context());
  await page.goto('/');
  await expect(page.locator('#toolbar .tool').first()).toBeVisible();
  await expect(page.locator('#btn-calls')).toHaveCount(0);
  expect(requests).toEqual([]);
});
test('Урок на доске с тремя клиентами LiveKit', async () => {
  test.skip(!process.env.LIVEKIT_E2E_URL, 'Нужен локальный LiveKit');
  test.setTimeout(110000);
  const dir = mkdtempSync(path.join(tmpdir(), 'abax-board-'));
  const srv = createAppServer({
    dbPath: ':memory:',
    assetsDir: dir,
    staticDir: path.resolve('dist'),
    jwtSecret: 'test-board-only',
    devAuth: true,
    enforceLimits: false,
    callsEnabled: true,
    callsDevMode: true,
    livekitUrl: process.env.LIVEKIT_E2E_URL,
    livekitApiKey: process.env.LIVEKIT_E2E_KEY,
    livekitApiSecret: process.env.LIVEKIT_E2E_SECRET,
  });
  const base = (await srv.listen(0, '127.0.0.1')).url;
  srv.app.opts.publicWebUrl = base;
  const browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const errors: string[] = [];
  const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
  const capture = async (p: Page, name: string) => {
    if (process.env.ABAX_SHOTS) await p.screenshot({ path: path.join(process.env.ABAX_SHOTS, name + '.png') });
  };
  try {
    const owner = await login(base, 'teacher@example.com');
    const teacher = await device(browser, base, { session: owner.token, name: 'Анна' });
    await teacher.addInitScript(() => {
      localStorage.setItem('abax.tips-disabled', '1');
      const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      const tracked: MediaStreamTrack[] = [];
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await getMedia(constraints);
        tracked.push(...stream.getTracks());
        return stream;
      };
      Object.assign(window, { captureCount: () => tracked.filter((t) => t.readyState === 'live').length });
      const play = HTMLMediaElement.prototype.play;
      let block = true;
      HTMLMediaElement.prototype.play = function () {
        if (block && this instanceof HTMLAudioElement && this.closest('.bc-tile')) {
          block = false;
          return Promise.reject(new DOMException('Проверка воспроизведения', 'NotAllowedError'));
        }
        return play.call(this);
      };
    });
    const a = await openAt(teacher, base + '/', errors);
    await new Board(a).rect(380, 260, 480, 330);
    const link = await createInvite(a);
    await a.locator('.share-close').click();
    await expect(a.locator('#share-dialog')).toHaveCount(0);
    await expect(async () => {
      await a.locator('#btn-calls').click();
      await expect(btn(a, 'Начать аудиозвонок')).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 15000 });
    await btn(a, 'Начать аудиозвонок').click();
    const tracks = () => a.evaluate(() => (window as unknown as { captureCount: () => number }).captureCount());
    expect(await tracks()).toBe(0);
    await capture(a, 'entry');
    a.setDefaultTimeout(9000);
    await btn(a, 'Проверить микрофон').click();
    await expect(btn(a, 'Остановить проверку микрофона')).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(a.locator('.bc-popup')).toBeHidden();
    expect(await tracks()).toBe(0);
    await a.locator('#btn-calls').click();
    await btn(a, 'Начать аудиозвонок').click();
    let creates = 0;
    a.on('request', (req) => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/calls') creates++;
    });
    await btn(a, 'Начать звонок').evaluate((n: HTMLButtonElement) => {
      n.click();
      n.click();
    });
    await expect(a.locator('.bc-status')).toHaveText('Ждём собеседника', { timeout: 15000 });
    expect(creates).toBe(1);
    const pages = [a];
    for (const name of ['Мария', 'Иван']) {
      const p = await openAt(await device(browser, base, { name }), link, errors, 'guest');
      pages.push(p);
      await p.locator('.ns-action').filter({ hasText: 'Присоединиться' }).click({ timeout: 15000 });
      await p.locator('.bc-primary').click();
      await expect(p.locator('.bc-tile')).toHaveCount(pages.length, { timeout: 15000 });
    }
    await btn(a, 'Включить звук').click();
    await expect(btn(a, 'Включить звук')).toBeHidden();
    for (const p of pages) await btn(p, 'Включить камеру').click();
    for (const p of pages) {
      await expect
        .poll(
          () =>
            p
              .locator('.bc-tile audio')
              .evaluateAll((nodes) => nodes.filter((n) => (n as HTMLAudioElement).currentTime > 0).length),
          { timeout: 12000 },
        )
        .toBe(2);
      await expect
        .poll(
          () =>
            p
              .locator('.bc-tile video')
              .evaluateAll((nodes) => nodes.filter((n) => (n as HTMLVideoElement).videoWidth > 0).length),
          { timeout: 12000 },
        )
        .toBe(3);
    }
    await a.locator('.bc-tile').filter({ hasText: 'Мария' }).getByRole('button').click();
    for (const width of [1440, 768, 360]) {
      await a.setViewportSize({ width, height: 820 });
      await expect
        .poll(() =>
          a.evaluate(() => {
            const r = document.querySelector('.bc-panel')!.getBoundingClientRect(),
              t = document.querySelector('#toolbar')!.getBoundingClientRect();
            return (
              r.right <= innerWidth &&
              r.bottom <= innerHeight &&
              (t.right <= r.left || t.left >= r.right || t.bottom <= r.top || t.top >= r.bottom)
            );
          }),
        )
        .toBe(true);
      await capture(a, 'grid-' + width);
    }
    await a.setViewportSize({ width: 1440, height: 900 });
    await btn(a, 'Свернуть').click();
    await btn(a, 'Выключить микрофон').click();
    await capture(a, 'compact');
    const board = new Board(a);
    const before = (await board.elements()).length;
    await board.rect(340, 420, 460, 550);
    expect(await board.elements()).toHaveLength(before + 1);
    await btn(a, 'Открыть звонок').click();
    await btn(pages[1], 'Выключить камеру').click();
    await expect(a.locator('.bc-tile video:visible')).toHaveCount(2);
    await expect
      .poll(() =>
        a
          .locator('.bc-tile')
          .filter({ hasText: 'Мария' })
          .locator('audio')
          .evaluate((n) => ((n as HTMLAudioElement).srcObject as MediaStream)?.getAudioTracks()[0]?.readyState),
      )
      .toBe('live');
    await btn(pages[2], 'Ещё').click();
    await expect(btn(pages[2], 'Завершить для всех')).toHaveCount(0);
    await pages[2].keyboard.press('Escape');
    await btn(pages[2], 'Выйти').click();
    await expect(a.locator('.bc-tile')).toHaveCount(2);
    await pages[2].locator('#btn-calls').click();
    await pages[2].locator('.bc-popup button').filter({ hasText: 'Присоединиться' }).click();
    await pages[2].locator('.bc-primary').click();
    await expect(a.locator('.bc-tile')).toHaveCount(3, { timeout: 15000 });
    await expect(a.locator('.bc-tile audio')).toHaveCount(3);
    await btn(a, 'Ещё').click();
    await btn(a, 'Настройки звонков').click();
    await expect(a.locator('.bc-form')).toBeVisible();
    await capture(a, 'devices');
    await a.locator('.bc-form summary').click();
    await a.locator('.bc-diag').scrollIntoViewIfNeeded();
    await capture(a, 'settings');
    await a.keyboard.press('Escape');
    await expect(a.locator('.bc-form')).toHaveCount(0);
    await btn(a, 'Ещё').click();
    a.once('dialog', (d) => d.accept());
    await btn(a, 'Завершить для всех').click();
    for (const p of pages) await expect(p.locator('.bc-panel')).toBeHidden({ timeout: 12000 });
    await expect.poll(tracks).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
