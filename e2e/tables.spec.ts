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
  await page.getByRole('button', { name: 'Цвет ячеек и текста' }).click();
  await page.getByRole('button', { name: '#ffdc4a', exact: true }).click();
  expect(Object.values((await read()).cells).filter(c => c.fill === '#ffdc4a')).toHaveLength(4);
  await board.click({ x: 280, y: 310 }, { button: 'right' });
  await page.locator('.table-popup').getByRole('button', { name: 'Объединить ячейки' }).click();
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
