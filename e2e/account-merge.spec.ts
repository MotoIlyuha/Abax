import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/app';
import { DEV_GOOGLE, DEV_TELEGRAM } from '../server/auth-flows';

for (const qr of [false, true])
  test(
    'занятый Telegram и объединение с сохранением второго профиля через ' + (qr ? 'QR-код' : 'провайдера'),
    async ({ page, browser }) => {
      test.slow();
      const tmp = mkdtempSync(path.join(tmpdir(), 'abax-merge-'));
      const srv = createAppServer({
        dbPath: ':memory:',
        assetsDir: tmp,
        devAuth: true,
        jwtSecret: 'test-merge',
        staticDir: path.resolve('dist'),
      });
      const phone = qr ? await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true }) : null;
      try {
        const base = (await srv.listen(0, '127.0.0.1')).url;
        srv.db
          .prepare(
            "INSERT INTO users (id,tg_id,display_name,name_custom,avatar,created_at,updated_at) VALUES ('old',?,'Мария',1,'🦊',1,1)",
          )
          .run(DEV_TELEGRAM.subject);
        await page.addInitScript((url) => {
          localStorage.setItem('doska.apiUrl', url);
          localStorage.setItem('abax.analytics-consent', 'rejected');
        }, base);
        await page.route('https://**', (r) => r.abort());
        await page.goto(base);
        await page.locator('.ob-step1 .ob-google').click();
        await expect(page.getByText('Создаём ваш профиль')).toBeVisible();
        await expect(page.getByText('Уже пользовались Abax?')).toBeVisible();
        await page.locator('.ob-link .ob-telegram').click();
        await expect(page.locator('.ob-step2 .ob-msg')).toContainText('объединить');
        await page.locator('.ob-step2 .merge-entry').click();
        const dialog = page.locator('.account-merge');
        await dialog.getByText('Google', { exact: true }).click();
        if (phone) {
          await phone.addInitScript((url) => {
            localStorage.setItem('doska.apiUrl', url);
            localStorage.setItem('abax.analytics-consent', 'rejected');
          }, base);
          await phone.route('https://**', (r) => r.abort());
          await phone.goto(base);
          await phone.locator('.ob-step1 .ob-telegram').click();
          await expect(phone.locator('.ob-returning')).toBeVisible();
          const started = page.waitForResponse((r) => r.url().endsWith('/qr/start'));
          await dialog.locator('.device-login').click();
          const ticket = await (await started).json();
          await phone.goto(base + '/?route=board#device=' + ticket.key);
          await expect(phone.locator('.device-check')).toHaveText(await page.locator('.device-check').innerText());
          await phone.getByText('Разрешить объединение', { exact: true }).click();
          await expect(dialog.locator('label')).toHaveCount(2);
          await expect(dialog).toContainText('На обоих устройствах');
        } else await dialog.getByText('Telegram', { exact: true }).click();
        await expect(dialog.locator('label')).toHaveCount(2);
        await dialog.getByText('Мария', { exact: true }).click();
        await dialog.getByRole('button', { name: 'Объединить аккаунты' }).click();
        await expect(dialog).toHaveCount(0);
        await expect(page.locator('#onboarding')).toHaveCount(0);
        expect(
          srv.db.prepare('SELECT tg_id,display_name,avatar FROM users WHERE google_sub=?').get(DEV_GOOGLE.subject),
        ).toMatchObject({ tg_id: DEV_TELEGRAM.subject, display_name: 'Мария', avatar: '🦊' });
        await expect(page.locator('#collab-presence .user-avatar.self')).toHaveAttribute('aria-label', /Мария/);
        if (phone) {
          await phone.evaluate(() => window.dispatchEvent(new Event('focus')));
          await expect(phone.locator('.device-dialog')).toContainText('Аккаунты объединены');
          await phone.getByText('Начать работу', { exact: true }).click();
          await phone.reload();
          await expect(phone.locator('#collab-presence .user-avatar.self')).toHaveAttribute('aria-label', /Мария/);
          const devices = await phone.request.get(base + '/api/devices');
          expect((await devices.json()).devices).toHaveLength(2);
        }
        await page.keyboard.press('Control+Comma');
        await page.locator('.sd-nav-item', { hasText: 'Профиль' }).click();
        await expect(page.locator('.ps-account .merge-entry')).toBeVisible();
      } finally {
        await phone?.close();
        await srv.close();
        rmSync(tmp, { recursive: true, force: true });
      }
    },
  );
