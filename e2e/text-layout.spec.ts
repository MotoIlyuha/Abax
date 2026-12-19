import { expect, test } from './fixtures';
import type { TableEl } from '../src/tables/model';

for (const target of ['text', 'shape', 'stikyNote', 'table'] as const) {
  test('общие настройки текста сохраняются для ' + target, async ({ board, page }) => {
    if (target === 'shape') {
      await board.rect(260, 280, 560, 480);
      await page.keyboard.press('Enter');
    } else {
      await board.tool(target === 'text' ? 't' : target === 'stikyNote' ? 'n' : 'j');
      await board.click(target === 'stikyNote' ? { x: 500, y: 400 } : { x: 260, y: 280 });
      if (target === 'table') await page.keyboard.press('Enter');
    }
    await page.keyboard.insertText('Первый');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.insertText('Второй');

    const menu = page.locator('#quick-menu');
    const font = menu.getByRole('button', { name: 'Шрифт', exact: true });
    await font.click();
    const fonts = page.getByRole('listbox', { name: 'Шрифт' });
    await expect(fonts.getByRole('option')).toHaveCount(25);
    await fonts.getByRole('option', { name: 'Shantell Sans', exact: true }).click();
    await expect(font).toHaveAttribute('data-value', 'Shantell Sans');
    await expect.poll(() => page.evaluate(async () =>
      (await document.fonts.load('16px "Shantell Sans"', 'Я')).some(face => face.status === 'loaded'))).toBe(true);

    await menu.getByRole('button', { name: 'Список', exact: true }).click();
    const list = page.getByRole('group', { name: 'Список' });
    await expect(list).toHaveCSS('flex-direction', 'row');
    await expect(list.locator('.panel-grip')).toHaveCount(0);
    for (const title of ['Маркированный список', 'Нумерованный список']) {
      const option = list.getByRole('button', { name: title });
      await expect(option.locator('svg')).toBeVisible();
      expect(await option.textContent()).toBe('');
      await expect.poll(() => option.evaluate(el => el.getAttribute('title') ?? el.getAttribute('data-tip'))).toBe(title);
    }
    await list.getByRole('button', { name: 'Маркированный список' }).click();
    await expect(list.getByRole('button', { name: 'Маркированный список' })).toHaveAttribute('aria-pressed', 'true');
    await list.getByRole('button', { name: 'Нумерованный список' }).click();
    await expect(page.locator('[contenteditable] [data-list-marker="2. "]')).toBeVisible();
    const direction = menu.getByRole('button', { name: 'Направление текста' });
    await direction.click();
    await expect(direction).toHaveAttribute('aria-pressed', 'true');
    const editor = page.locator(target === 'table' ? '.table-editor' : '.inplace-edit[contenteditable]');
    await expect(editor).toHaveCSS('writing-mode', 'vertical-rl');
    await editor.press(target === 'table' ? 'Tab' : 'Enter');
    const snapshot = (await board.elements())[0];
    const content = target === 'table' ? Object.values((snapshot as TableEl).cells)[0] : snapshot;
    expect(content).toMatchObject({ text: 'Первый\nВторой', font: 'Shantell Sans', list: 'number', vertical: true });
    await page.keyboard.press('Control+s');
    await page.reload();
    await board.ready();
    expect((await board.elements())[0]).toEqual(snapshot);
  });
}

test('при выделении ячеек с разными шрифтами Spring dropdown показывает «Разные»', async ({ board, page }) => {
  await board.tool('j');
  await board.click({ x: 220, y: 280 });
  const font = page.locator('#quick-menu').getByRole('button', { name: 'Шрифт', exact: true });
  await font.click();
  await page.getByRole('option', { name: 'Bitter', exact: true }).click();
  await expect(page.locator('.board-font-menu')).toHaveCount(0);
  await board.drag([{x: 250, y: 300}, {x: 520, y: 300}]);
  await expect(font).toHaveAttribute('data-value', '');
  await expect(font).toContainText('Разные');
  await font.click();
  await expect(page.getByRole('option', { name: 'Разные' })).toHaveAttribute('aria-disabled', 'true');
  await font.press('End');
  await font.press('Enter');
  await expect(font).toHaveAttribute('data-value', 'Times New Roman');
});

test('названия гарнитур используют свой шрифт и прокручиваются штатным ползунком', async ({ board, page }) => {
  await board.tool('j');
  await board.click({ x: 220, y: 280 });
  const font = page.locator('#quick-menu').getByRole('button', { name: 'Шрифт', exact: true });
  await font.click();
  const menu = page.getByRole('listbox', { name: 'Шрифт' });
  const scroller = menu.locator('.ss-scroll-content');
  const thumb = menu.locator('.oscroll-thumb-y');
  const scrollTop = () => scroller.evaluate(el => el.scrollTop);
  await expect(menu.getByRole('option', { name: 'Bitter', exact: true }).locator('.ss-opt-text')).toHaveCSS('font-family', /^Bitter,/);
  await expect(menu.getByRole('option', { name: 'Shantell Sans', exact: true }).locator('.ss-opt-text')).toHaveCSS('font-family', /^"Shantell Sans",/);
  await expect(thumb).toBeVisible();
  await scroller.hover();
  await page.mouse.wheel(0, 90);
  await expect.poll(scrollTop).toBeGreaterThan(0);
  const before = await scrollTop();
  const box = (await thumb.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 35, { steps: 6 });
  await page.mouse.up();
  await expect.poll(scrollTop).toBeGreaterThan(before);
  await font.press('End');
  await expect(menu.getByRole('option', { name: 'Times New Roman', exact: true })).toBeInViewport();
  await font.press('Enter');
  await expect(font).toHaveAttribute('data-value', 'Times New Roman');
});
