import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/app';
import { DEV_GOOGLE, DEV_TELEGRAM } from '../server/auth-flows';

test('занятый Telegram, проверка обоих профилей и объединение с сохранением второго', async ({ page }) => {
  test.slow();
  const tmp = mkdtempSync(path.join(tmpdir(), 'abax-merge-'));
  const srv = createAppServer({
    dbPath: ':memory:',
    assetsDir: tmp,
    devAuth: true,
    jwtSecret: 'test-merge',
    staticDir: path.resolve('dist'),
  });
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
    await dialog.getByText('Telegram', { exact: true }).click();
    await expect(dialog.locator('label')).toHaveCount(2);
    await dialog.getByText('Мария', { exact: true }).click();
    await dialog.getByRole('button', { name: 'Объединить аккаунты' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('#onboarding')).toHaveCount(0);
    expect(
      srv.db.prepare('SELECT tg_id,display_name,avatar FROM users WHERE google_sub=?').get(DEV_GOOGLE.subject),
    ).toMatchObject({ tg_id: DEV_TELEGRAM.subject, display_name: 'Мария', avatar: '🦊' });
    await expect(page.locator('#collab-presence .user-avatar.self')).toHaveAttribute('aria-label', /Мария/);
    await page.keyboard.press('Control+Comma');
    await page.locator('.sd-nav-item', { hasText: 'Профиль' }).click();
    await expect(page.locator('.ps-account .merge-entry')).toBeVisible();
  } finally {
    await srv.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
