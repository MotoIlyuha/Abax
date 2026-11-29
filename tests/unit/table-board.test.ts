import { describe, expect, it } from 'vitest';
import { createTable, singleCell } from '../../src/tables/model';
import { tableLayout } from '../../src/tables/geometry';
import { applyHandle, elementAABB, hitTest } from '../../src/geom';
import { sanitizeElement } from '../../src/file';

describe('Таблица на доске', () => {
  let n = 0;
  const table = createTable('t', -20, 30, () => String(++n));
  it('использует одинаковые границы для выделения и изменения размера', () => {
    expect(elementAABB(table)).toEqual({ x0: -20, x1: 700, y0: 30, y1: 210 });
    expect(hitTest(table, 0, 50, 0)).toBe(true);
    expect(tableLayout(table).locate(220, 90)).toEqual(singleCell(1, 1));
    const resized = applyHandle(table, { kind: 'resize', dx: 1, dy: 0 }, { x: 1420, y: 100, p: 0 });
    expect(resized.type === 'table' && resized.columns[0].size).toBe(480);
  });
  it('восстанавливает таблицу и отклоняет дубли полос и перекрывающиеся объединения', () => {
    expect(sanitizeElement(JSON.parse(JSON.stringify(table)))).toEqual(table);
    expect(sanitizeElement({ ...table, rows: [table.rows[0], table.rows[0]] })).toBeNull();
    const range = { top: 0, bottom: 2, left: 0, right: 0 };
    expect(sanitizeElement({ ...table, merges: [range, range] })).toBeNull();
  });
});
