import { describe, expect, it } from 'vitest';
import { cellKey, changeCells, createTable, deleteBands, expandRange, insertBand, mergeCells, singleCell, splitCells } from '../../src/tables/model';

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

describe('перемещение строк и столбцов', () => {
  it('сохраняет содержимое и целые объединения, запрещая разрывать их', async () => {
    const { createTable, cellKey, moveBands } = await import('../../src/tables/model');
    let id = 0;
    const table = createTable('t', 0, 0, () => String(++id), 4, 3);
    table.cells[cellKey(table, 0, 0)] = { text: 'Значение', fill: '#abcdef' };
    table.merges = [{ top: 0, bottom: 1, left: 0, right: 0 }];
    const moved = moveBands(table, 'rows', 0, 1, 4);
    expect(moved.rows.map(b => b.id)).toEqual([table.rows[2].id, table.rows[3].id, table.rows[0].id, table.rows[1].id]);
    expect(moved.cells[cellKey(moved, 2, 0)]).toEqual({ text: 'Значение', fill: '#abcdef' });
    expect(moved.merges).toEqual([{ top: 2, bottom: 3, left: 0, right: 0 }]);
    expect(moveBands(table, 'rows', 0, 0, 4)).toBe(table);
    expect(moveBands(table, 'rows', 2, 2, 1)).toBe(table);
  });
});
