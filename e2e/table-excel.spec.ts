import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { expect, test } from './fixtures';
import { cellKey, type TableEl } from '../src/tables/model';

test('системный буфер установленного Excel и Chromium в обе стороны', async ({ page, board }) => {
  test.skip(process.env.ABAX_TEST_EXCEL !== '1', 'Требуются настольный Excel и Chromium с окном');
  test.setTimeout(90000);
  const excel = spawn('pwsh', ['-NoProfile','-STA','-File', path.join(__dirname,'excel-clipboard.ps1')], { windowsHide:true });
  const lines = createInterface({input:excel.stdout})[Symbol.asyncIterator]();
  const errors: string[] = [];
  excel.stderr.on('data', d => errors.push(String(d)));
  try {
    const ready = await lines.next();
    expect(ready.value, errors.join('')).toBe('READY');
    await page.bringToFront();
    await board.move({x:210,y:250});
    await page.keyboard.press('Control+v');
    await expect.poll(() => board.count('table')).toBe(1);
    const table = (await board.elements())[0] as TableEl;
    const value = (r: number,c: number) => table.cells[cellKey(table,r,c)]?.text;
    expect(table.rows).toHaveLength(2);
    expect(table.columns).toHaveLength(5);
    expect([value(0,0),value(0,1),value(0,2),value(1,0),value(1,1)]).toEqual(['00123','15','25%','Стоимость\nруб.','Итого']);
    expect(value(0,3)).toContain('2026');
    expect(table.merges).toHaveLength(1);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+c');
    excel.stdin.end('paste\n');
    const result = await lines.next();
    expect(result.done,errors.join('')).toBe(false);
    expect(JSON.parse(result.value!)).toMatchObject({ code:'00123',result:'15',percent:'25%',multiline:'Стоимость\nруб.',merged:true,total:'Итого',fill:65535,date:value(0,3) });
  } finally { if (!excel.stdin.writableEnded) excel.stdin.end('close\n'); }
});
