import { test, expect } from '@playwright/test';
import { Board } from './fixtures';

test('в Tauri скрыты демонстрация, её настройка и совет', async ({ page }) => {
  // Признак Tauri доступен до запуска приложения, как в WebView2.
  await page.addInitScript(() => {
    (window as Window & { __TAURI__?: unknown }).__TAURI__ = { core: { invoke: async () => null } };
    localStorage.setItem('doska.settings', JSON.stringify({ showPresentInMenu: true }));
  });
  const board = new Board(page);
  await board.open();

  await expect(page.locator('#btn-present')).toBeHidden();
  await expect(page.locator('#main-menu [data-action="present"]')).toHaveCount(0);
  await page.locator('#btn-present').dispatchEvent('click');
  expect(page.context().pages()).toHaveLength(1);

  await page.keyboard.press('Control+Comma');
  const dialog = page.locator('#settings-dialog');
  await expect(dialog.getByRole('switch', { name: 'Показывать кнопку «Демонстрация экрана»' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Советы', exact: true }).click();
  await expect(dialog.locator('.tips-library-card[data-tip-id="present"]')).toHaveCount(0);

  await page.reload();
  await board.ready();
  await expect(page.locator('#main-menu [data-action="present"]')).toHaveCount(0);
  expect((await board.state()).settings.showPresentInMenu).toBe(true);
});
