import { expect, test } from './fixtures';
import type { TableEl } from '../src/table';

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
