import { test, expect } from './host';
import { type TableEl } from '../src/table';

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
});
