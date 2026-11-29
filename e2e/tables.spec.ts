import { expect, test } from './fixtures';
import type { TableEl } from '../src/tables/model';

test('создание таблицы, правка ячейки, оформление диапазона и вставка строки', async ({ page, board }) => {
  const read = async () => (await board.elements()).find(e => e.type === 'table') as unknown as TableEl;
  await board.tool('j');
  await board.click({ x: 220, y: 280 });
  expect((await read()).rows).toHaveLength(3);
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Стоимость');
  await page.keyboard.press('Tab');
  expect(Object.values((await read()).cells)[0].text).toBe('Стоимость');
  await board.drag([{ x: 520, y: 365 }, { x: 250, y: 300 }]);
  await page.getByRole('button', { name: 'Цвет ячеек, рамки и текста' }).click();
  await page.locator('.ctx-panel[data-kind=style] .ctx-all-colors [data-c="#ffdc4a"]').click();
  expect(Object.values((await read()).cells).filter(c => c.fill === '#ffdc4a')).toHaveLength(4);
  await board.click({ x: 280, y: 310 }, { button: 'right' });
  await page.locator('#quick-menu').getByRole('button', { name: 'Объединить ячейки' }).click();
  expect((await read()).merges).toEqual([{ top: 0, left: 0, bottom: 1, right: 1 }]);
  await page.locator('.table-mark[aria-label="Вставить строку ниже"]').click();
  expect((await read()).rows).toHaveLength(4);
  await page.keyboard.press('Control+z');
  expect((await read()).rows).toHaveLength(3);
});

test('блокировка защищает таблицу от правки, перемещения и удаления', async ({page,board}) => {
  await board.tool('j');
  await board.click({x:240,y:300});
  await page.getByRole('button',{name:'Действия с диапазоном'}).click();
  await page.getByRole('button',{name:'Заблокировать таблицу',exact:true}).click();
  await page.keyboard.press('Escape');
  await board.drag([{x:300,y:300},{x:340,y:340}]);
  await page.keyboard.press('Delete');
  const t = (await board.elements())[0];
  expect(t).toMatchObject({type:'table', locked:true,x:240,y:300,cells:{}});
  await board.click({x:270,y:330},{button:'right'});
  await page.getByRole('button',{name:'Разблокировать таблицу'}).click();
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Правка');
  await page.keyboard.press('Tab');
  expect(Object.values(((await board.elements())[0] as TableEl).cells)[0].text).toBe('Правка');
});

test('штатное меню таблицы показывает подходящие иконки структуры', async ({ page, board }) => {
  await board.tool('j');
  await board.click({ x: 220, y: 280 });
  const menu = page.locator('#quick-menu');
  const merge = menu.getByRole('button', { name: 'Объединить ячейки' });
  const split = menu.getByRole('button', { name: 'Разделить ячейки' });
  const read = async () => (await board.elements()).find(e => e.type === 'table') as TableEl;

  await expect(merge).toBeHidden();
  await expect(split).toBeHidden();
  for (const name of ['Добавить строку вниз', 'Добавить столбец справа']) {
    const add = menu.getByRole('button', { name });
    await expect(add.locator('svg')).toBeVisible();
    await add.click();
  }
  const grown = await read();
  expect(grown.rows).toHaveLength(4);
  expect(grown.columns).toHaveLength(4);
  await board.drag([{ x: 250, y: 300 }, { x: 520, y: 365 }]);
  await expect(merge.locator('svg')).toBeVisible();
  await expect(split).toBeHidden();
  await merge.click();
  await board.click({ x: 250, y: 300 });
  await expect(merge).toBeHidden();
  await expect(split.locator('svg')).toBeVisible();
  await split.click();
  expect((await read()).merges).toEqual([]);
  await board.click({ x: 250, y: 300 });
  await expect(merge).toBeHidden();
  await expect(split).toBeHidden();
});

test('штатная панель цвета независимо оформляет ячейки, рамку и текст диапазона', async ({ page, board }) => {
  await board.tool('j');
  await board.click({ x: 220, y: 280 });
  await board.drag([{ x: 250, y: 300 }, { x: 520, y: 365 }]);
  await page.locator('#quick-menu [data-ctx="style"]').click();
  const panel = page.locator('.ctx-panel[data-kind=style]');
  const tab = (name: string) => panel.getByRole('tab', { name, exact: true });
  const swatch = (color: string) => panel.locator('.ctx-all-colors [data-c="' + color + '"]');
  await expect(tab('Ячейка')).toHaveAttribute('aria-selected', 'true');
  await swatch('#ffdc4a').click();
  await tab('Рамка').click();
  await swatch('#bd0a0a').click();
  await tab('Текст').click();
  await expect(tab('Цвет текста')).toHaveAttribute('aria-selected', 'true');
  await swatch('#bd0a0a').click();
  await tab('Выделение').click();
  await swatch('#ffdc4a').click();

  const cells = async () => Object.values(((await board.elements())[0] as TableEl).cells);
  expect(await cells()).toHaveLength(4);
  for (const cell of await cells()) {
    expect(cell).toMatchObject({ fill: '#ffdc4a', border: '#bd0a0a', color: '#bd0a0a', background: '#ffdc4a' });
  }
  await panel.getByRole('button', { name: 'Без выделения' }).click();
  await tab('Рамка').click();
  await panel.getByRole('button', { name: 'Сбросить цвет рамки' }).click();
  for (const cell of await cells()) {
    expect(cell).toMatchObject({ fill: '#ffdc4a', color: '#bd0a0a' });
    expect(cell.border).toBeUndefined();
    expect(cell.background).toBeUndefined();
  }
});

test('штатные форматирование, выравнивание и размер применяются к выделенным ячейкам', async ({ page, board }) => {
  await board.tool('j');
  await board.click({ x: 220, y: 280 });
  await board.drag([{ x: 250, y: 300 }, { x: 520, y: 365 }]);
  const menu = page.locator('#quick-menu');
  const format = menu.getByRole('button', { name: 'Форматирование', exact: true });
  await format.click();
  const formatting = page.getByRole('group', { name: 'Форматирование текста' });
  for (const flag of ['bold', 'italic', 'underline', 'strike']) {
    const toggle = formatting.locator('[data-text-flag="' + flag + '"]');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  }
  await format.click();
  await menu.getByRole('button', { name: 'Выравнивание текста', exact: true }).click();
  const align = page.locator('.ctx-panel[data-kind=align]');
  await align.getByTitle('По центру').click();
  await align.getByTitle('Снизу').click();
  const size = menu.getByRole('textbox', { name: 'Размер текста' });
  await size.fill('42');
  await size.press('Enter');
  await expect(size).toHaveValue('42');
  const read = async () => (await board.elements())[0] as TableEl;
  const cells = Object.values((await read()).cells);
  expect(cells).toHaveLength(4);
  for (const cell of cells) {
    expect(cell).toMatchObject({
      bold: true, italic: true, underline: true, strike: true, size: 42, align: 'center', valign: 'bottom',
    });
  }
  await page.keyboard.press('Control+z');
  for (const cell of Object.values((await read()).cells)) {
    expect(cell.size).toBeUndefined();
    expect(cell.align).toBe('center');
  }
});

test('штатное форматирование применяет подчёркивание только к выбранному слову', async ({ page, board }) => {
  await board.tool('j');
  await board.click({ x: 220, y: 280 });
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Первое второе');
  await page.keyboard.press('Home');
  for (let i = 0; i < 'Первое'.length; i++) await page.keyboard.press('Shift+ArrowRight');
  await page.locator('#quick-menu').getByRole('button', { name: 'Форматирование', exact: true }).click();
  await page.getByRole('group', { name: 'Форматирование текста' }).locator('[data-text-flag="underline"]').click();
  await page.locator('.table-editor').press('Tab');
  const table = (await board.elements())[0] as TableEl;
  expect(Object.values(table.cells)[0].runs?.[0]).toMatchObject({ n: 6, underline: true });
  await page.keyboard.press('Control+s');
  await page.reload();
  await board.ready();
  expect(((await board.elements())[0] as TableEl).cells).toEqual(table.cells);
});

test('добавление стоит в начале меню, удаление доступно для целой строки или столбца', async ({ page, board }) => {
  await board.tool('j');
  await board.click({ x: 220, y: 280 });
  const menu = page.locator('#quick-menu');
  const buttons = menu.locator(':scope > button:visible');
  const removeRow = menu.getByRole('button', { name: 'Удалить строку', exact: true });
  const removeColumn = menu.getByRole('button', { name: 'Удалить столбец', exact: true });
  const read = async () => (await board.elements())[0] as TableEl;
  const original = await read();
  await expect(buttons.nth(0)).toHaveAttribute('title', 'Добавить строку вниз');
  await expect(buttons.nth(1)).toHaveAttribute('title', 'Добавить столбец справа');
  await expect(removeRow).toBeHidden();
  await expect(removeColumn).toBeHidden();

  await board.click({ x: 260, y: 365 });
  await page.getByRole('button', { name: 'Выделить строки', exact: true }).click();
  await expect(buttons.nth(2)).toHaveAttribute('title', 'Удалить строку');
  await expect(removeRow.locator('svg')).toBeVisible();
  await expect(removeColumn).toBeHidden();
  await removeRow.click();
  expect((await read()).rows).toEqual([original.rows[0], original.rows[2]]);

  await board.click({ x: 500, y: 300 });
  await page.getByRole('button', { name: 'Выделить столбцы', exact: true }).click();
  await expect(buttons.nth(2)).toHaveAttribute('title', 'Удалить столбец');
  await expect(removeColumn.locator('svg')).toBeVisible();
  await expect(removeRow).toBeHidden();
  await removeColumn.click();
  expect((await read()).columns).toEqual([original.columns[0], original.columns[2]]);
  await page.keyboard.press('Control+z');
  expect((await read()).columns).toEqual(original.columns);
});

test('иконка удаляет несколько выбранных полос или всю таблицу', async ({ page, board }) => {
  await board.tool('j');
  await board.click({ x: 220, y: 280 });
  const menu = page.locator('#quick-menu');
  const button = (name: string) => menu.getByRole('button', { name, exact: true });
  const read = async () => (await board.elements())[0] as TableEl;
  const original = await read();

  await board.drag([{ x: 250, y: 300 }, { x: 740, y: 365 }]);
  await expect(button('Удалить строки')).toHaveAttribute('title', 'Удалить строки');
  await button('Удалить строки').click();
  expect((await read()).rows).toEqual([original.rows[2]]);
  await page.keyboard.press('Control+z');

  await board.drag([{ x: 250, y: 300 }, { x: 520, y: 420 }]);
  await expect(button('Удалить столбцы')).toHaveAttribute('title', 'Удалить столбцы');
  await button('Удалить столбцы').click();
  expect((await read()).columns).toEqual([original.columns[2]]);
  await page.keyboard.press('Control+z');

  await board.drag([{ x: 250, y: 300 }, { x: 740, y: 420 }]);
  await expect(button('Удалить строки')).toBeHidden();
  await expect(button('Удалить столбцы')).toBeHidden();
  await expect(menu.locator(':scope > button:visible').nth(2)).toHaveAttribute('title', 'Удалить таблицу');
  await button('Удалить таблицу').click();
  expect(await board.count('table')).toBe(0);
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(original);

  await board.click({ x: 220, y: 300 });
  await button('Удалить таблицу').click();
  expect(await board.count('table')).toBe(0);
});

test('ползунок скругления доступен в панели цвета только для всей таблицы', async ({ page, board }) => {
  await board.tool('j');
  await board.click({ x: 220, y: 280 });
  const color = page.locator('#quick-menu [data-ctx="style"]');
  const panel = page.locator('.ctx-panel[data-kind=style]:not(.mm-closing)');
  const radius = panel.getByRole('slider', { name: 'Скругление углов' });
  await color.click();
  await expect(panel).toBeVisible();
  await expect(radius).toHaveCount(0);
  await color.click();
  await page.getByRole('button', { name: 'Выделить таблицу', exact: true }).click();
  await color.click();
  await expect(radius).toBeVisible();
  await radius.press('End');
  await expect(radius).toHaveAttribute('aria-valuenow', '50');
  expect(((await board.elements())[0] as TableEl).radius).toBe(50);
  await page.keyboard.press('Control+z');
  expect(((await board.elements())[0] as TableEl).radius).toBeUndefined();
  if (await panel.isVisible()) await color.click();
  await board.click({ x: 250, y: 310 });
  await color.click();
  await expect(panel).toBeVisible();
  await expect(radius).toHaveCount(0);
});
