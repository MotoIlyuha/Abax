import { describe, expect, it } from 'vitest';
import { cellKey, changeCells, createTable, deleteBands, expandRange, insertBand, mergeCells, singleCell, splitCells } from '../../src/table';

function fixture() {
  let id = 0;
  return createTable('table', 4, 8, () => String(++id));
}
describe('Структура таблицы', () => {
  it('создаёт девять пустых ячеек и ограничивает размер до создания полос', () => {
    const t = fixture();
    expect(t.rows.map(r => r.size)).toEqual([60, 60, 60]);
    expect(t.columns.map(c => c.size)).toEqual([240, 240, 240]);
    expect(t.cells).toEqual({});
    expect(() => createTable('t', 0, 0, () => '', 10000, 10000)).toThrow(RangeError);
  });
  it('собирает значения, расширяет выделение и переносит содержимое при удалении первой строки объединения', () => {
    const range = { top: 0, left: 0, bottom: 1, right: 1 };
    const original = changeCells(fixture(), range, (_, r, c) => ({ text: String(r * 2 + c) }));
    const merged = mergeCells(original, range);
    expect(expandRange(merged, singleCell(1, 1))).toEqual(range);
    const inserted = insertBand(merged, 'rows', 1, 'new');
    expect(inserted.merges[0].bottom).toBe(2);
    const reduced = deleteBands(inserted, 'rows', 0, 0)!;
    expect(reduced.cells[cellKey(reduced, 0, 0)].text).toBe('0\n1\n2\n3');
    expect(reduced.merges).toEqual([range]);
    expect(splitCells(reduced, singleCell(0, 1)).merges).toEqual([]);
    expect(original.cells[cellKey(original, 0, 0)].text).toBe('0');
    expect(deleteBands(original, 'columns', 0, 2)).toBeNull();
  });
});
