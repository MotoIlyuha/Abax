import { test, expect } from '@playwright/test';
import { Board } from './fixtures';

for (const savedChoice of [true, false]) {
  test(`в Tauri демонстрация скрыта при сохранённой настройке ${savedChoice}`, async ({ page }) => {
    // Признак Tauri доступен до запуска приложения, как в WebView2.
    await page.addInitScript(choice => {
      (window as Window & { __TAURI__?: unknown }).__TAURI__ = { core: { invoke: async () => null } };
      if (!localStorage.getItem('doska.settings')) {
        localStorage.setItem('doska.settings', JSON.stringify({ toolbarPos: 'left', showPresentInMenu: choice }));
      }
    }, savedChoice);
    const board = new Board(page);
    await board.open();
    expect((await board.state()).settings.showPresentInMenu).toBe(savedChoice);

    await expect(page.locator('#btn-present')).toBeHidden();
    await expect(page.locator('#main-menu [data-action="present"]')).toHaveCount(0);
    await page.locator('#btn-present').dispatchEvent('click');
    expect(page.context().pages()).toHaveLength(1);

    await page.keyboard.press('Control+Comma');
    const dialog = page.locator('#settings-dialog');
    await expect(dialog.getByRole('switch', { name: 'Показывать кнопку «Демонстрация экрана»' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Советы', exact: true }).click();
    await expect(dialog.locator('.tips-library-card[data-tip-id="present"]')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'О проекте', exact: true }).click();
    await expect(dialog.locator('.sd-about-features')).not.toContainText('окно демонстрации');
    await dialog.getByRole('button', { name: 'Горячие клавиши', exact: true }).click();
    await expect(dialog.locator('.hk-note')).not.toContainText('окно демонстрации');

    await page.reload();
    await board.ready();
    await expect(page.locator('#main-menu [data-action="present"]')).toHaveCount(0);
    expect((await board.state()).settings.showPresentInMenu).toBe(savedChoice);
  });
}
