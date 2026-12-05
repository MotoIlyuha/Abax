// Правая боковая панель (SPEC_CHAT §5): кнопка ЧУ «вливается» в кнопку закрытия, переключатель режимов,
// F1 — «Справка», закрытие кнопкой и Esc, Drawer на узком экране.
import { expect, test } from './fixtures';

test.describe('боковая панель', () => {
  test('ЧУ открывает панель, переключатель режимов, F1, закрытие кнопкой и Esc', async ({ board, page }) => {
    await page.evaluate(() => {
      localStorage.setItem('doska.devMode', '1');
      localStorage.setItem('doska.plan', 'pro');
    });
    await page.reload();
    await board.ready();
    const panel = page.locator('#side-panel');
    const close = page.locator('#side-panel-close');
    const notify = page.locator('#btn-notify');
    const mode = panel.locator('.sp-mode');
    await page.evaluate(() => (window as any).__doska.notify({ title: 'Капибара', body: 'присоединился к доске', icon: 'join' }));
    await expect(page.locator('#notify-stack .ns-card')).toBeVisible();

    await notify.click();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('role', 'complementary');
    await expect(close).toBeVisible();
    await expect(notify).toBeHidden(); // «влилась» в кнопку закрытия
    await expect(notify).toHaveAttribute('aria-expanded', 'true');
    await expect(mode).toHaveAttribute('data-value', 'notify');
    await expect(page.locator('#notify-stack')).toBeHidden(); // открыта панель ЧУ — стопки нет
    // кнопка закрытия — узкий язычок слева, заходит на рамку на 1 px и отступает от верха на 14 px
    await expect.poll(async () => {
      const p = (await panel.boundingBox())!;
      const c = (await close.boundingBox())!;
      return [Math.round(p.x - (c.x + c.width)), Math.round(c.y - p.y), Math.round(c.width), Math.round(p.width)];
    }).toEqual([-1, 14, 19, 360]);
    // шапка уехала влево: «Поделиться» левее кнопки закрытия
    const share = (await page.locator('#btn-share').boundingBox())!;
    expect(share.x + share.width).toBeLessThan((await close.boundingBox())!.x);

    // переключатель → «История изменений»: кнопка ЧУ снова видна слева от кнопки закрытия
    await mode.click();
    await page.locator('.ss-menu [data-value="history"]').click();
    await expect(mode).toHaveAttribute('data-value', 'history');
    await expect(notify).toBeVisible();
    await expect(notify).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(async () => {
      const n = (await notify.boundingBox())!;
      const c = (await close.boundingBox())!;
      return Math.round(c.x - (n.x + n.width));
    }).toBe(12);
    // щелчок по ЧУ — снова режим ЧУ
    await notify.click();
    await expect(mode).toHaveAttribute('data-value', 'notify');
    await expect(notify).toBeHidden();

    // F1 — «Справка», повторный F1 — закрывает
    await page.keyboard.press('F1');
    await expect(mode).toHaveAttribute('data-value', 'help');
    await expect(page.locator('#btn-help')).toHaveAttribute('aria-expanded', 'false');
    await expect(panel.locator('.pv-help')).toBeVisible();
    await page.keyboard.press('F1');
    await expect(panel).toBeHidden();
    await expect(page.locator('#btn-help')).toHaveAttribute('aria-expanded', 'false');

    // кнопка закрытия и Esc закрывают; фокус — на кнопку ЧУ
    await page.locator('#btn-help').click();
    await page.locator('#help-menu').getByRole('button', { name: 'Справка' }).click();
    await expect(panel).toBeVisible();
    await close.click();
    await expect(panel).toBeHidden();
    await expect(close).toBeHidden();
    await expect(notify).toBeVisible();
    await notify.click();
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(notify).toBeFocused();
    void board;
  });

  for (const width of [320, 375, 700]) {
    test.describe(`правый Drawer на ширине ${width} px`, () => {
      test.use({ viewport: { width, height: 800 }, hasTouch: true });

      test('закрывается крестиком и касанием подложки без события на холсте', async ({ board, page }) => {
        const help = page.locator('#btn-help');
        const helpItem = page.locator('#help-menu').getByRole('button', { name: 'Справка' });
        const panel = page.getByRole('dialog', { name: 'Боковая панель' });
        const close = panel.getByRole('button', { name: 'Закрыть панель' });
        await page.locator('#board').evaluate(el => {
          el.dataset.pointerdowns = '0';
          el.addEventListener('pointerdown', () => { el.dataset.pointerdowns = '1'; });
        });
        await help.tap();
        await helpItem.tap();
        await expect(panel).toHaveClass(/drawer-right/);
        await expect.poll(async () => {
          const box = (await panel.boundingBox())!;
          return [Math.round(box.x + box.width), box.y, box.width, box.height];
        }).toEqual([width, 0, Math.min(360, width - 32), 800]);
        await expect(close).toBeVisible();
        await close.tap();
        await expect(panel).toBeHidden();
        await expect(help).toBeFocused();

        await help.tap();
        await helpItem.tap();
        await page.touchscreen.tap(12, 400);
        await expect(panel).toBeHidden();
        await expect(page.locator('.drawer-backdrop')).toHaveCount(0);
        await expect(page.locator('#board')).toHaveAttribute('data-pointerdowns', '0');
        await expect(help).toBeFocused();
        void board;
      });
    });
  }

  test('переключает режимы и сохраняет содержимое при изменении ширины', async ({ board, page }) => {
    await page.setViewportSize({ width: 759, height: 800 });
    await page.locator('#btn-notify').click();
    const panel = page.locator('#side-panel');
    const mode = panel.locator('.sp-mode');
    await mode.click();
    await expect(mode).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(mode).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toBeVisible();

    await mode.click();
    await panel.locator('.ss-menu [data-value="help"]').click();
    const search = panel.getByRole('searchbox', { name: 'Поиск по справке' });
    await search.fill('масштаб');
    for (const width of [760, 375]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(panel).toHaveAttribute('role', width < 760 ? 'dialog' : 'complementary');
      await expect(search).toHaveValue('масштаб');
      await expect(search).toBeFocused();
      await expect(page.locator('.drawer-backdrop')).toHaveCount(width < 760 ? 1 : 0);
    }
    await page.keyboard.press('Escape');
    await expect(search).toHaveValue('');
    await expect(panel).toBeVisible();

    await panel.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(panel.getByRole('link', { name: 'Сообщить о проблеме' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(mode).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(page.locator('#btn-notify')).toBeFocused();
    void board;
  });
});
