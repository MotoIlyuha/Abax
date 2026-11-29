import { test, expect } from './host';
import { type TableEl } from '../src/tables/model';

test('два участника редактируют разные ячейки во время вставки строки', async ({ host, join }) => {
  await host.board.tool('j');
  await host.board.click({x:260,y:290});
  const guest = await join(await host.share(), 'Редактор');
  await guest.board.click({x:300,y:310});
  await guest.page.keyboard.press('Delete');
  expect(await guest.board.count('table')).toBe(1);
  await host.setRight('Редактор',0,'edit');
  await expect(guest.page.locator('body')).not.toHaveClass(/readonly-mode/);
  if (await host.dialog.isVisible()) await host.page.keyboard.press('Escape');
  await guest.board.tool('v');
  await guest.board.dblclick({x:555,y:385});
  await guest.page.keyboard.insertText('Значение гостя');
  await host.board.dblclick({x:300,y:310});
  await host.page.keyboard.insertText('Значение автора');
  await host.page.keyboard.press('Tab');
  await host.page.locator('.table-mark[aria-label="Вставить строку выше"]').click();
  await guest.page.keyboard.press('Tab');
  for (const board of [host.board, guest.board]) {
    await expect.poll(async () => {
      const t = (await board.elements())[0] as TableEl;
      return [t.rows.length, t.cells[t.rows[1].id+':'+t.columns[0].id]?.text, t.cells[t.rows[2].id+':'+t.columns[1].id]?.text];
    }).toEqual([4,'Значение автора','Значение гостя']);
  }
  // Меню остаётся открытым, пока второй участник вносит следующую правку.
  await host.board.drag([{x:280,y:310},{x:540,y:310}]);
  await host.page.getByRole('button',{name:'Действия с диапазоном'}).click();
  await guest.board.dblclick({x:790,y:490});
  await guest.page.keyboard.insertText('Новая правка');
  await guest.page.keyboard.press('Tab');
  const lastCell = async () => {
    const t = (await host.board.elements())[0] as TableEl;
    return t.cells[t.rows[3].id+':'+t.columns[2].id]?.text;
  };
  await expect.poll(lastCell).toBe('Новая правка');
  await host.page.getByRole('button',{name:'Объединить ячейки'}).click();
  expect(((await host.board.elements())[0] as TableEl).merges).toHaveLength(1);
  expect(await lastCell()).toBe('Новая правка');
});

test('запрет копирования охватывает диапазоны таблицы у гостя',async ({host,join}) => {
  await host.board.tool('j');
  await host.board.click({x:260,y:290});
  await host.page.evaluate(() => {
    const s = (window as any).__doska.state;
    s.project.ownerPlan = 'pro';
    s.project.permissions = {allowCopy:false};
  });
  const guest = await join(await host.share(),'Читатель');
  await guest.board.tool('v');
  await guest.board.drag([{x:290,y:320},{x:550,y:390}]);
  expect((await guest.board.state()).selection).toEqual([]);
  expect(await guest.page.locator('.table-range').isVisible()).toBe(false);
  const written = await guest.page.evaluate(() => {
    const data = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent('copy',{clipboardData:data,bubbles:true,cancelable:true}));
    return data.types;
  });
  expect(written).toEqual([]);
});
