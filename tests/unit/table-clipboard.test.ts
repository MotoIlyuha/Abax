import { describe, it, expect } from 'vitest';
import { cellKey, createTable, mergeCells, singleCell, wholeTable } from '../../src/tables/model';
import { pasteRange, readTableClipboard, readTSV, writeTableClipboard } from '../../src/tables/clipboard';

let id = 0;
const uid = () => String(++id);
function clipboard(entries: Record<string, string>) {
  return { getData: (k: string) => entries[k] || '', setData: (k: string, v: string) => { entries[k] = v; } } as DataTransfer;
}
describe('Обмен диапазонами', () => {
  it('читает пустые поля, кавычки и абзацы внутри значений', () => {
    expect(readTSV('00123\t"Итого\r\n""руб."""\t\r\n\t\t\r\n')).toEqual([['00123','Итого\n"руб."',''],['','','']]);
    expect(readTableClipboard(clipboard({'text/plain':'Два\nабзаца'}), false, uid)).toBeNull();
  });
  it('переносит отображаемые значения, формат класса Excel и объединения в обоих направлениях', () => {
    const data = clipboard({ 'text/html': '<style>.xl1{background-color:#ffcc00;color:red}</style><table><tr><td rowspan="2" class="xl1">00123</td><td>15%</td></tr><tr><td>Сумма<br>100</td></tr></table>', 'text/plain':'устаревшее' });
    const t = readTableClipboard(data, false, uid)!;
    expect(t.cells[cellKey(t,0,0)]).toMatchObject({ text: '00123', color:'red', fill:'rgb(255, 204, 0)' });
    expect(t.cells[cellKey(t,1,1)].text).toBe('Сумма\n100');
    expect(t.merges).toEqual([{top:0,left:0,bottom:1,right:0}]);
    const external = clipboard({});
    writeTableClipboard(external,t,wholeTable(t),true);
    expect(readTableClipboard(external,false,uid)?.cells).toEqual(t.cells);
    expect(readTSV(external.getData('text/plain'))).toEqual([['00123','15%'],['','Сумма\n100']]);
    expect(external.getData('text/html')).toContain('rowspan="2"');
  });
  it('расширяет таблицу, отклоняет частичное пересечение и заполняет диапазон одним значением', () => {
    const t = createTable('t',0,0,uid);
    const merged = mergeCells(t,{top:0,left:0,bottom:1,right:1});
    const src = readTableClipboard(clipboard({'text/plain':'a\tb\nc\td'}),false,uid)!;
    expect(() => pasteRange(merged,singleCell(1,1),src,uid)).toThrow(/разделите/);
    const {next} = pasteRange(merged,singleCell(2,2),src,uid);
    expect(next.rows).toHaveLength(4);
    expect(next.cells[cellKey(next,3,3)].text).toBe('d');
    const scalar = readTableClipboard(clipboard({'text/plain':'00123'}),true,uid)!;
    expect(Object.values(pasteRange(t,wholeTable(t),scalar,uid).next.cells).map(c => c.text)).toEqual(Array(9).fill('00123'));
  });
  it('сохраняет стиль отдельного слова при переносе через HTML', () => {
    const input = clipboard({'text/html':'<table><tr><td>До <b style="color:red">важно</b> после</td></tr></table>'});
    const t = readTableClipboard(input,false,uid)!;
    const cell = t.cells[cellKey(t,0,0)];
    expect(cell.text).toBe('До важно после');
    expect(cell.runs).toEqual([{n:3},{n:5,bold:true,color:'red'}]);
    const out = clipboard({});
    writeTableClipboard(out,t,wholeTable(t),false);
    const html = new DOMParser().parseFromString(out.getData('text/html'),'text/html');
    expect(html.querySelector('span[style*="bold"]')?.textContent).toBe('важно');
  });
  it('переносит подчёркивание и зачёркивание ячейки через HTML', () => {
    const t = createTable('t', 0, 0, uid, 1, 1);
    t.cells[cellKey(t, 0, 0)] = { text: 'Важное', underline: true, strike: true };
    const out = clipboard({});
    writeTableClipboard(out, t, wholeTable(t), false);
    const restored = readTableClipboard(out, false, uid)!;
    expect(restored.cells[cellKey(restored, 0, 0)].runs).toMatchObject([{ n: 6, underline: true, strike: true }]);
  });
});
