import { test, expect, chromium, type Page } from '@playwright/test';
import { createAppServer } from '../server/app';
import { device, login, openAt, createInvite, stateOf } from './night5-helpers';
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
      localStorage.setItem('doska.devMode', '1');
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
    await a.setViewportSize({ width: 974, height: 974 });
    await a.locator('#btn-notify').click();
    await expect(a.locator('#side-panel')).toBeVisible();
    await expect(async () => {
      await a.locator('#btn-calls').click();
      await expect(btn(a, 'Начать аудиозвонок')).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 15000 });
    await expect(a.locator('#btn-calls .bc-top-count')).toBeHidden();
    await expect(a.locator('#btn-calls')).toHaveCSS('border-radius', '50%');
    const callButtonSize = await a.locator('#btn-calls').evaluate((n) => {
      const { width, height } = n.getBoundingClientRect();
      return { width, height };
    });
    expect(callButtonSize.width).toBeCloseTo(callButtonSize.height, 1);
    const popupStart = await btn(a, 'Начать аудиозвонок').evaluate((n: HTMLButtonElement) => {
      n.click();
      const popup = document.querySelector('.bc-popup')!;
      return getComputedStyle(popup).overflowY;
    });
    expect(popupStart).toBe('hidden');
    await expect(a.locator('.bc-popup')).not.toHaveClass(/bc-opening/);
    await expect(a.locator('.bc-popup')).toHaveCSS('overflow-y', 'auto');
    const popupGeometry = await a.locator('.bc-popup').evaluate((p) => {
      const rect = p.getBoundingClientRect();
      const buttonLeft = document.querySelector('#btn-calls')!.getBoundingClientRect().left;
      const side = document.querySelector<HTMLElement>('#side-panel:not([hidden])');
      const rightEdge = Math.min(innerWidth, side?.getBoundingClientRect().left ?? innerWidth) - 8;
      return { width: rect.width, offset: rect.left - buttonLeft, available: rightEdge - buttonLeft };
    });
    expect(popupGeometry.width).toBeGreaterThanOrEqual(280);
    if (popupGeometry.available >= 280) expect(Math.abs(popupGeometry.offset)).toBeLessThan(1);
    else expect(popupGeometry.offset).toBeLessThan(0);
    const tracks = () => a.evaluate(() => (window as unknown as { captureCount: () => number }).captureCount());
    expect(await tracks()).toBe(0);
    await capture(a, 'entry');
    a.setDefaultTimeout(9000);
    await btn(a, 'Проверить микрофон').click();
    await expect(btn(a, 'Остановить проверку микрофона')).toBeVisible();
    const closeOverflow = await a.getByRole('button', { name: 'Закрыть' }).evaluate((n: HTMLButtonElement) => {
      n.click();
      return getComputedStyle(document.querySelector('.bc-popup')!).overflowY;
    });
    expect(closeOverflow).toBe('hidden');
    await expect(a.locator('.bc-popup')).toBeHidden();
    await a.locator('#side-panel-close').click();
    await expect(a.locator('#side-panel')).toBeHidden();
    await a.setViewportSize({ width: 1440, height: 900 });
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
    await expect(a.locator('#btn-calls')).toBeVisible();
    await expect(a.locator('.bc-top-count')).toHaveText('1');
    await expect(a.locator('#btn-calls .bc-quality')).toBeVisible();
    await expect(a.locator('#btn-calls')).toHaveAttribute('aria-label', /качество|связь|связи/i);
    await expect(a.locator('.bc-status')).toHaveAttribute('data-quality', /связь|связи/i);
    expect(
      await a
        .locator('#btn-calls')
        .evaluate(
          (n) =>
            !!(
              n.compareDocumentPosition(document.getElementById('collab-presence')!) & Node.DOCUMENT_POSITION_PRECEDING
            ),
        ),
    ).toBe(true);
    expect(creates).toBe(1);
    // Чистый телефон открывает временную ссылку без профиля и согласия на захват звука.
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await phone.addInitScript((url) => localStorage.setItem('doska.apiUrl', url), base);
    const projectId = await stateOf(a, (s) => s.project.id);
    const headers = { Authorization: 'Bearer ' + owner.token };
    const endpoint = base + '/api/projects/' + encodeURIComponent(projectId) + '/call';
    const { call } = await (await a.request.get(endpoint, { headers })).json();
    const response = await a.request.post(endpoint + '/phone', { headers, data: { callId: call.id } });
    expect(response.status()).toBe(200);
    const { token } = await response.json();
    const guest = await openAt(phone, base + '/#phone=' + token, errors, 'guest');
    await expect(guest.locator('#onboarding')).toHaveCount(0);
    expect(await stateOf(guest, (s) => s.project.id)).toBe(projectId);
    await expect(guest.locator('.bc-primary')).toHaveText('Подключиться');
    await expect(guest.locator('.bc-panel')).toBeHidden();
    await guest.locator('.bc-primary').click();
    await expect(guest.locator('.bc-tile')).toHaveCount(2, { timeout: 15000 });
    const mobileBoard = new Board(guest);
    const desktopBoard = new Board(a);
    const initial = await desktopBoard.count();
    await expect.poll(() => mobileBoard.count()).toBe(initial);
    await mobileBoard.tool('r');
    await guest.mouse.move(110, 340);
    await guest.mouse.down();
    await guest.mouse.move(220, 420, { steps: 10 });
    await guest.mouse.up();
    await expect.poll(() => desktopBoard.count()).toBe(initial + 1);
    await desktopBoard.rect(500, 300, 610, 380);
    await expect.poll(() => mobileBoard.count()).toBe(initial + 2);
    await btn(guest, 'Выйти').click();
    await expect(a.locator('.bc-tile')).toHaveCount(1, { timeout: 15000 });
    await phone.close();
    const pages = [a];
    for (const name of ['Мария', 'Иван']) {
      const p = await openAt(await device(browser, base, { name }), link, errors, 'guest');
      pages.push(p);
      await p.locator('.ns-action').filter({ hasText: 'Присоединиться' }).click({ timeout: 15000 });
      await p.locator('.bc-primary').click();
      await expect(p.locator('.bc-tile')).toHaveCount(pages.length, { timeout: 15000 });
    }
    await expect
      .poll(() => a.locator('#collab-presence .user-avatar[data-call-quality]').count(), { timeout: 15000 })
      .toBeGreaterThanOrEqual(2);
    await expect
      .poll(() => a.locator('.bc-tile[data-call-quality]:not([data-call-quality="unknown"])').count(), {
        timeout: 15000,
      })
      .toBeGreaterThan(0);
    await expect.poll(() => a.locator('.bc-tile.bc-speaking').count(), { timeout: 15000 }).toBeGreaterThan(0);
    await expect
      .poll(() => a.locator('#collab-presence .user-avatar.call-speaking').count(), { timeout: 5000 })
      .toBeGreaterThan(0);
    await expect
      .poll(() =>
        a
          .locator('.bc-tile.bc-speaking')
          .first()
          .evaluate((n) => getComputedStyle(n, '::after').borderTopWidth),
      )
      .toBe('3px');
    const frames = await a.locator('#collab-presence .user-avatar[data-call-quality]').evaluateAll((nodes) =>
      nodes.map((node) => {
        const face = node.querySelector('.ua-circle')!;
        return [
          getComputedStyle(node, '::before').content,
          getComputedStyle(node, '::after').content,
          getComputedStyle(face).boxShadow,
          getComputedStyle(face).borderTopWidth,
          node.clientWidth - face.clientWidth,
        ];
      }),
    );
    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) {
      expect(frame.slice(0, 4)).toEqual(['""', 'none', 'none', '0px']);
      expect(frame[4]).toBeGreaterThanOrEqual(4);
      expect(frame[4]).toBeLessThanOrEqual(10);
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
      const pairs = a.locator('.bc-bar .bc-split');
      await expect(pairs).toHaveCount(2);
      expect(
        await pairs.evaluateAll((groups) =>
          groups.every((group) => {
            const [toggle, arrow] = Array.from(group.children, (child) => child.getBoundingClientRect());
            return toggle.top === arrow.top && toggle.bottom === arrow.bottom && toggle.right === arrow.left;
          }),
        ),
      ).toBe(true);
      await capture(a, 'grid-' + width);
    }
    await a.setViewportSize({ width: 1440, height: 900 });
    await btn(a, 'Свернуть').click();
    await btn(a, 'Выключить микрофон').click();
    const silent = a.locator('.bc-tile:has(.bc-muted:not([hidden]))').first();
    await expect(silent).not.toHaveClass(/bc-speaking/);
    await expect(silent).toHaveCSS('box-shadow', 'none');
    await expect(a.locator('#collab-presence .ua-muted').first()).toBeVisible();
    await expect(a.locator('#collab-presence [data-mic-muted] .ua-circle').first()).toHaveCSS('top', '2px');
    await capture(a, 'compact');
    const board = new Board(a);
    const before = (await board.elements()).length;
    await board.rect(340, 420, 460, 550);
    expect(await board.elements()).toHaveLength(before + 1);
    await btn(a, 'Развернуть').click();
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
    await pages[2].locator('#btn-calls').click();
    await expect(btn(pages[2], 'Завершить для всех')).toHaveCount(0);
    await pages[2].keyboard.press('Escape');
    await btn(pages[2], 'Выйти').click();
    await expect(a.locator('.bc-tile')).toHaveCount(2);
    await pages[2].locator('#btn-calls').click();
    await pages[2].locator('.bc-popup').getByRole('button', { name: 'Подключиться', exact: true }).click();
    await pages[2].locator('.bc-primary').click();
    await expect(a.locator('.bc-tile')).toHaveCount(3, { timeout: 15000 });
    await expect(a.locator('.bc-tile audio')).toHaveCount(3);
    await expect(a.locator('.bc-tile span').filter({ hasText: 'Мария' })).toHaveText('Мария');
    for (const [name, title] of [
      ['Выбрать микрофон', 'Микрофон'],
      ['Выбрать камеру', 'Камера'],
    ]) {
      const trigger = btn(a, name);
      await trigger.click();
      const menu = a.getByRole('listbox', { name: title, exact: true });
      await expect(menu.getByText('По умолчанию')).toBeVisible();
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await expect(trigger).toHaveAttribute('aria-controls', (await menu.getAttribute('id'))!);
      const center = await trigger.evaluate(
        (el) => el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2,
      );
      const origin = await menu.evaluate(
        (el) => parseFloat(getComputedStyle(el).left) + parseFloat(getComputedStyle(el).transformOrigin),
      );
      expect(Math.abs(center - origin)).toBeLessThan(2);
      await a.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
    }
    await a.locator('.bc-bar').getByRole('button', { name: 'Настройки', exact: true }).click();
    await expect(a.locator('.bc-form')).toBeVisible();
    await expect(a.locator('.bc-form .ss-trigger').first()).toBeVisible();
    await expect(a.locator('.bc-form .ss-trigger').first()).toHaveCSS('max-width', '180px');
    await expect(a.locator('.bc-form select')).toHaveCount(0);
    await expect(a.locator('.bc-form input[type="checkbox"]')).toHaveCount(3);
    await expect(a.locator('.bc-form input[type="checkbox"][role="switch"]')).toHaveCount(3);
    await expect(a.locator('.bc-form .bc-switch .switch-track').first()).toHaveCSS('width', '34px');
    await capture(a, 'devices');
    await a.locator('.bc-form summary').click();
    await a.locator('.bc-diag').scrollIntoViewIfNeeded();
    await capture(a, 'settings');
    await a.keyboard.press('Escape');
    await expect(a.locator('.bc-form')).toHaveCount(0);
    await a.locator('#btn-calls').click();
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
