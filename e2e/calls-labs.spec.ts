import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { createAppServer, type AppServer } from '../server/app';
import { skipOnboarding } from './fixtures';

const LK_KEY = 'abax_test_key';
const LK_SECRET = 'abax_test_secret_with_minimum_32_characters';

function mockLiveKitTwirpFetch(): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const method = url.split('/').pop();
    if (method === 'CreateRoom') return new Response(JSON.stringify({ name: body.name }), { status: 200 });
    if (method === 'ListParticipants') return new Response(JSON.stringify({ participants: [] }), { status: 200 });
    return new Response(JSON.stringify({}), { status: 200 });
  };
}

test.describe('Стенд звонков /labs/calls и изоляция от доски', () => {
  test('при выключенном Feature Flag /labs/calls/ возвращает 404 и API закрыт', async ({ request }) => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'abax-calls-off-'));
    const srv = createAppServer({
      dbPath: ':memory:',
      assetsDir: path.join(tmp, 'assets'),
      jwtSecret: 'e2e-calls-off',
      staticDir: path.join(__dirname, '..', 'dist'),
    });
    const base = (await srv.listen(0, '127.0.0.1')).url;
    try {
      const pageRes = await request.get(`${base}/labs/calls/`);
      expect(pageRes.status()).toBe(404);
      const cfgRes = await request.get(`${base}/api/calls/config`);
      expect(cfgRes.status()).toBe(200);
      expect(await cfgRes.json()).toMatchObject({ enabled: false, canCreate: false, reason: 'calls-disabled' });
    } finally {
      await srv.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('на обычной доске нет ссылок на /labs/calls и не загружается SDK звонков', async ({ page }) => {
    const loadedUrls: string[] = [];
    page.on('request', (req) => loadedUrls.push(req.url()));
    await page.addInitScript(() => {
      localStorage.setItem(
        'doska.profile',
        JSON.stringify({ version: 1, onboarded: true, name: 'Тестер', cursorId: 'default' }),
      );
    });
    await page.goto('/');
    await expect(page.locator('#toolbar .tool').first()).toBeVisible();
    await expect(page.locator('a[href*="calls"]')).toHaveCount(0);
    expect(loadedUrls.some((u) => /livekit|labs\/calls/i.test(u))).toBe(false);
  });

  test('стенд не захватывает микрофон при открытии и корректно обрабатывает отказ прав и чужую комнату', async ({
    browser,
  }) => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'abax-calls-e2e-'));
    const srv: AppServer = createAppServer({
      dbPath: ':memory:',
      assetsDir: path.join(tmp, 'assets'),
      jwtSecret: 'e2e-calls-secret',
      staticDir: path.join(__dirname, '..', 'dist'),
      callsEnabled: true,
      callsDevMode: false,
      callsAllowUsers: ['allowed@abax.example'],
      livekitUrl: 'ws://127.0.0.1:7880',
      livekitApiKey: LK_KEY,
      livekitApiSecret: LK_SECRET,
      fetch: mockLiveKitTwirpFetch(),
    });
    const base = (await srv.listen(0, '127.0.0.1')).url;

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, locale: 'ru-RU' });
    await skipOnboarding(ctx);
    await ctx.addInitScript(() => {
      let gumCalls = 0;
      (window as unknown as { __gumCalls: () => number }).__gumCalls = () => gumCalls;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          enumerateDevices: async () => [],
          addEventListener: () => {},
          removeEventListener: () => {},
          getUserMedia: async () => {
            gumCalls++;
            const err = new Error('Permission denied');
            err.name = 'NotAllowedError';
            throw err;
          },
        },
      });
    });

    try {
      const page = await ctx.newPage();
      await page.setViewportSize({ width: 360, height: 740 });
      await page.goto(`${base}/labs/calls/`);
      await expect(page.getByTestId('flag-badge')).toContainText('Feature Flag: ON');
      await expect(page.getByTestId('connection-state')).toContainText('Idle');

      // Захват медиа не должен запускаться при открытии страницы
      expect(await page.evaluate(() => (window as unknown as { __gumCalls: () => number }).__gumCalls())).toBe(0);
      await expect(page.locator('.cl-participants')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
      // Без аккаунта в allowlist кнопка создания комнаты отключена
      await expect(page.getByTestId('create-room-btn')).toBeDisabled();

      // Попытка подключиться к несуществующей/чужой комнате
      await page.getByTestId('call-id-input').fill('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
      await page.getByTestId('join-code-input').fill('wrong_join_token_123456');
      await page.getByTestId('join-with-mic-btn').click();
      await expect(page.getByTestId('connection-state')).toContainText('Failed');
      await expect(page.getByTestId('global-banner')).toContainText('не найдена');
      expect(await page.evaluate(() => (window as unknown as { __gumCalls: () => number }).__gumCalls())).toBe(0);

      // Создаём реальную комнату на сервере от имени разрешённого пользователя
      const hostRes = await page.request.post(`${base}/api/auth/anon`, {
        data: { deviceToken: 'allowed-tester-device-token-123456789012345' },
      });
      const hostAuth = (await hostRes.json()) as { token: string; user: { id: string } };
      srv.db.prepare('UPDATE users SET email = ? WHERE id = ?').run('allowed@abax.example', hostAuth.user.id);
      const createdRes = await page.request.post(`${base}/api/calls`, {
        headers: { Authorization: `Bearer ${hostAuth.token}` },
        data: { title: 'Проверка отказа микрофона' },
      });
      const created = (await createdRes.json()) as { call: { id: string; joinCode: string } };

      // Гость с верным кодом получает отказ getUserMedia -> ошибка, состояние не подвисает
      await page.getByTestId('call-id-input').fill(created.call.id);
      await page.getByTestId('join-code-input').fill(created.call.joinCode);
      await page.getByTestId('join-with-mic-btn').click();
      await expect(page.getByTestId('connection-state')).toContainText('Failed');
      await expect(page.getByTestId('global-banner')).toContainText('Разрешите доступ');
      expect(await page.evaluate(() => (window as unknown as { __gumCalls: () => number }).__gumCalls())).toBe(1);
    } finally {
      await ctx.close();
      await srv.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
