import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/app';

test('Вход по QR-коду, отказ на телефоне, ручной ввод и завершение сеанса', async ({ page, browser }) => {
  test.slow();
  const tmp = mkdtempSync(path.join(tmpdir(), 'abax-devices-'));
  const srv = createAppServer({
    dbPath: ':memory:',
    assetsDir: tmp,
    devAuth: true,
    jwtSecret: 'test-devices',
    staticDir: path.resolve('dist'),
  });
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const base = (await srv.listen(0, '127.0.0.1')).url;
    const reply = await phone.request.post(base + '/api/auth/anon', { data: { deviceToken: 'm'.repeat(43) } });
    const { user, token } = await reply.json();
    srv.db
      .prepare("UPDATE users SET email='devices@example.org',display_name='Анна',name_custom=1,avatar='🦊' WHERE id=?")
      .run(user.id);
    for (const p of [page, phone]) {
      await p.addInitScript(
        ({ base, session }) => {
          localStorage.setItem('doska.apiUrl', base);
          localStorage.setItem('abax.analytics-consent', 'rejected');
          if (session) {
            localStorage.setItem('doska.session', session);
            localStorage.setItem(
              'doska.profile',
              JSON.stringify({ name: 'Анна', cursorId: 'default', onboarded: true, updatedAt: 1 }),
            );
          }
        },
        { base, session: p === phone ? token : '' },
      );
      await p.route('https://**', (r) => r.abort());
    }
    await page.goto(base);
    const start = page.waitForResponse((r) => r.url().endsWith('/qr/start'));
    await page.locator('.device-login').click();
    const ticket = await (await start).json();
    await expect(page.locator('.device-dialog canvas')).toBeVisible();
    await phone.goto(base + '/#device=' + ticket.key);
    await expect(phone.locator('.device-check')).toHaveText(await page.locator('.device-check').innerText());
    await phone.getByText('Отклонить', { exact: true }).click();
    await expect(page.locator('.device-dialog')).toContainText('Вход отклонён');
    const retry = page.waitForResponse((r) => r.url().endsWith('/qr/start'));
    await page.getByText('Получить новый код').click();
    const next = await (await retry).json();
    await page.locator('.device-dialog summary').click();
    const number = await page.locator('.device-number').innerText();
    await phone.locator('.device-dialog').getByText('Готово').click();
    await phone.keyboard.press('Control+Comma');
    await phone.locator('.sd-nav-item', { hasText: 'Устройства' }).click();
    // Повторное сканирование в открытой вкладке меняет только фрагмент адреса.
    await phone.goto(base + '/#device=' + next.key);
    await expect(phone.locator('.device-check')).toHaveText(await page.locator('.device-check').innerText());
    await phone.locator('.device-dialog > button').click();
    await phone.getByRole('button', { name: 'Подключить устройство', exact: true }).click();
    await phone.getByLabel('Код подключения').fill(number);
    await phone.locator('.device-connect button').click();
    await expect(phone.locator('.device-check')).toHaveText(await page.locator('.device-check').innerText());
    await phone.getByText('Подтвердить вход', { exact: true }).click();
    await expect(page.locator('.ob-returning')).toContainText('Вы вошли как Анна');
    await page.getByText('Начать работу', { exact: true }).click();
    await phone.locator('.device-dialog').getByText('Готово').click();
    await phone.locator('.device-refresh').click();
    await expect(phone.locator('.devices')).toContainText('QR-код');
    const active = await page.evaluate(() => localStorage.getItem('doska.session'));
    await phone.getByText('Завершить', { exact: true }).click();
    await phone.getByText('Завершить сеанс', { exact: true }).click();
    await expect(phone.locator('.devices')).toContainText('Других активных сеансов нет');
    expect(
      (await page.request.get(base + '/api/me', { headers: { Authorization: 'Bearer ' + active } })).status(),
    ).toBe(401);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.locator('.device-dialog')).toContainText('Сеанс завершён');
    await page.getByText('Войти снова', { exact: true }).click();
    await expect(page.locator('.ps-providers .device-login')).toBeVisible();
  } finally {
    await phone.close();
    await srv.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
