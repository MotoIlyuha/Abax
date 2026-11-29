import type { BaseEl, TextLayoutStyle, TextAlign, TextRun, TextVAlign } from '../types';

export interface TableBand { id: string; size: number }
export interface TableCell extends TextLayoutStyle {
  text: string;
  fill?: string;
  color?: string;
  background?: string;
  border?: string;
  size?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  align?: TextAlign;
  valign?: TextVAlign;
  runs?: TextRun[];
}
export interface CellRange { top: number; left: number; bottom: number; right: number }
export interface TableEl extends BaseEl {
  type: 'table';
  x: number; y: number;
  rows: TableBand[];
  columns: TableBand[];
  cells: Record<string, TableCell>;
  merges: CellRange[];
  radius?: number;
  locked?: boolean;
}
export type TableAxis = 'rows' | 'columns';
export const MAX_TABLE_CELLS = 100_000;
export const bandSize = { rows: 60, columns: 240 } as const;
export function validTableSize(rows: number, columns: number): boolean {
  return Number.isSafeInteger(rows) && Number.isSafeInteger(columns) &&
    rows > 0 && columns > 0 && rows * columns <= MAX_TABLE_CELLS;
}

export function createTable(id: string, x: number, y: number, nextId: () => string, rows = 3, columns = 3): TableEl {
  if (!validTableSize(rows, columns)) throw new RangeError('Слишком большая таблица');
  const bands = (count: number, size: number) => Array.from({ length: count }, () => ({ id: nextId(), size }));
  return { id, type: 'table', x, y, rows: bands(rows, bandSize.rows), columns: bands(columns, bandSize.columns), cells: {}, merges: [] };
}

export function cellKey(table: TableEl, row: number, column: number): string {
  return table.rows[row].id + ':' + table.columns[column].id;
}
export function wholeTable(table: TableEl): CellRange {
  return { top: 0, left: 0, bottom: table.rows.length - 1, right: table.columns.length - 1 };
}
export function singleCell(row: number, column: number): CellRange {
  return { top: row, bottom: row, left: column, right: column };
}
export function intersects(a: CellRange, b: CellRange): boolean {
  return a.top <= b.bottom && a.left <= b.right && b.top <= a.bottom && b.left <= a.right;
}
/** Выделение включает каждое затронутое объединение целиком. */
export function expandRange(table: TableEl, selection: CellRange): CellRange {
  const range = { ...selection };
  let changed: boolean;
  do {
    changed = false;
    for (const m of table.merges) {
      if (!intersects(range, m)) continue;
      if (m.top >= range.top && m.left >= range.left && m.bottom <= range.bottom && m.right <= range.right) continue;
      range.top = Math.min(range.top, m.top);
      range.left = Math.min(range.left, m.left);
      range.bottom = Math.max(range.bottom, m.bottom);
      range.right = Math.max(range.right, m.right);
      changed = true;
    }
  } while (changed);
  return range;
}

export function changeCells(table: TableEl, range: CellRange, edit: (cell: TableCell, r: number, c: number) => TableCell): TableEl {
  const cells = { ...table.cells };
  for (let r = range.top; r <= range.bottom; r++) {
    for (let c = range.left; c <= range.right; c++) {
      const key = cellKey(table, r, c);
      const cell = edit(cells[key] ?? { text: '' }, r, c);
      if (!cell.text && Object.keys(cell).every(k => k === 'text')) delete cells[key];
      else cells[key] = cell;
    }
  }
  return { ...table, cells };
}

export function mergeCells(table: TableEl, selection: CellRange): TableEl {
  const range = expandRange(table, selection);
  if (range.top === range.bottom && range.left === range.right) return table;
  const texts: string[] = [];
  const cleared = changeCells(table, range, cell => {
    if (cell.text) texts.push(cell.text);
    const { runs, ...style } = cell;
    return { ...style, text: '' };
  });
  const anchor = cellKey(table, range.top, range.left);
  cleared.cells[anchor] = { ...cleared.cells[anchor], text: texts.join('\n') };
  return { ...cleared, merges: [...table.merges.filter(m => !intersects(m, range)), range] };
}

export function splitCells(table: TableEl, selection: CellRange): TableEl {
  return { ...table, merges: table.merges.filter(m => !intersects(m, selection)) };
}

export function insertBand(table: TableEl, axis: TableAxis, index: number, id: string): TableEl {
  const bands = table[axis].slice();
  if (index < 0 || index > bands.length || !validTableSize(bands.length + 1, table[axis === 'rows' ? 'columns' : 'rows'].length)) {
    throw new RangeError('Невозможно добавить строку или столбец');
  }
  bands.splice(index, 0, { id, size: bands[Math.max(0, index - 1)].size });
  const start = axis === 'rows' ? 'top' : 'left', end = axis === 'rows' ? 'bottom' : 'right';
  const merges = table.merges.map(m => ({
    ...m, [start]: m[start] + Number(m[start] >= index), [end]: m[end] + Number(m[end] >= index),
  }));
  return { ...table, [axis]: bands, merges };
}

export function moveBands(table: TableEl, axis: TableAxis, first: number, last: number, boundary: number): TableEl {
  const count = table[axis].length;
  if (first < 0 || last >= count || first > last || boundary < 0 || boundary > count ||
      (boundary >= first && boundary <= last + 1)) return table;
  const order = Array.from({ length: count }, (_, i) => i);
  const moved = order.splice(first, last - first + 1);
  order.splice(boundary > last ? boundary - moved.length : boundary, 0, ...moved);
  const positions = new Map(order.map((old, index) => [old, index]));
  const start = axis === 'rows' ? 'top' : 'left', end = axis === 'rows' ? 'bottom' : 'right';
  const merges: CellRange[] = [];
  for (const merge of table.merges) {
    const indices = Array.from({ length: merge[end] - merge[start] + 1 }, (_, i) => positions.get(merge[start] + i)!);
    if (indices.some((index, i) => index !== indices[0] + i)) return table;
    merges.push({ ...merge, [start]: indices[0], [end]: indices[indices.length - 1] });
  }
  return { ...table, [axis]: order.map(i => table[axis][i]), merges };
}

/** Удаление последней полосы удаляет объект целиком. */
export function deleteBands(table: TableEl, axis: TableAxis, first: number, last: number): TableEl | null {
  const bands = table[axis].filter((_, i) => i < first || i > last);
  if (!bands.length) return null;
  const cells = { ...table.cells };
  const result = { ...table, [axis]: bands, cells, merges: [] as CellRange[] };
  const start = axis === 'rows' ? 'top' : 'left', end = axis === 'rows' ? 'bottom' : 'right';
  const count = last - first + 1;
  for (let i = first; i <= last; i++) {
    const cross = axis === 'rows' ? table.columns : table.rows;
    for (let j = 0; j < cross.length; j++) delete cells[axis === 'rows' ? cellKey(table, i, j) : cellKey(table, j, i)];
  }
  for (const m of table.merges) {
    if (m[start] >= first && m[end] <= last) continue;
    const from = m[start] < first ? m[start] : Math.max(first, m[start] - count);
    const to = m[end] < first ? m[end] : Math.max(first - 1, m[end] - count);
    const next = { ...m, [start]: from, [end]: to };
    const anchor = table.cells[cellKey(table, m.top, m.left)];
    if (anchor && m[start] >= first && m[start] <= last) cells[cellKey(result, next.top, next.left)] = anchor;
    if (next.top !== next.bottom || next.left !== next.right) result.merges.push(next);
  }
  return result;
}
