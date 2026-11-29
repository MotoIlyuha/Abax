import { type TableBand, type TableCell, type CellRange, validTableSize } from './model';
import { sanitizeRuns } from '../text-runs';

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
function bands(input: unknown[]): TableBand[] | null {
  const ids = new Set<string>(), result: TableBand[] = [];
  for (const b of input) {
    if (!record(b) || typeof b.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(b.id) || ids.has(b.id)
      || typeof b.size !== 'number' || !Number.isFinite(b.size) || b.size <= 0 || b.size > 1e7) return null;
    ids.add(b.id);
    result.push({ id: b.id, size: b.size });
  }
  return result;
}

export function readTableFields(raw: Record<string, unknown>) {
  if (!Array.isArray(raw.rows) || !Array.isArray(raw.columns) || !validTableSize(raw.rows.length, raw.columns.length)
    || !record(raw.cells) || !Array.isArray(raw.merges)) return null;
  const rows = bands(raw.rows), columns = bands(raw.columns);
  if (!rows || !columns || raw.merges.length > rows.length * columns.length / 2) return null;
  const rowIds = new Set(rows.map(b => b.id)), columnIds = new Set(columns.map(b => b.id));
  const cells: Record<string, TableCell> = {};
  for (const [key, value] of Object.entries(raw.cells)) {
    const ids = key.split(':');
    if (ids.length !== 2 || !rowIds.has(ids[0]) || !columnIds.has(ids[1]) || !record(value) || typeof value.text !== 'string') return null;
    const cell: TableCell = { text: value.text };
    for (const k of ['fill', 'color', 'background', 'border'] as const) {
      const color = value[k];
      if (typeof color === 'string' && /^(?:#[0-9a-f]{3,8}|rgba?\([\d.,%\s]+\)|[a-z]{1,24})$/i.test(color)) cell[k] = color;
    }
    if (typeof value.font === 'string' && /^[\p{L}\d -]{1,80}$/u.test(value.font)) cell.font = value.font;
    if (typeof value.size === 'number' && value.size >= 1 && value.size <= 512) cell.size = value.size;
    for (const k of ['bold', 'italic', 'underline', 'strike', 'vertical'] as const) if (typeof value[k] === 'boolean') cell[k] = value[k];
    if (value.align === 'left' || value.align === 'center' || value.align === 'right') cell.align = value.align;
    if (value.valign === 'top' || value.valign === 'middle' || value.valign === 'bottom') cell.valign = value.valign;
    if (value.list === 'bullet' || value.list === 'number') cell.list = value.list;
    const runs = sanitizeRuns(value.runs, cell.text.length);
    if (runs) cell.runs = runs;
    cells[key] = cell;
  }
  const occupied = new Uint8Array(rows.length * columns.length), merges: CellRange[] = [];
  for (const value of raw.merges) {
    if (!record(value)) return null;
    const { top, bottom, left, right } = value;
    if (typeof top !== 'number' || typeof bottom !== 'number' || typeof left !== 'number' || typeof right !== 'number'
      || ![top, bottom, left, right].every(Number.isSafeInteger) || top < 0 || bottom < top || bottom >= rows.length
      || left < 0 || right < left || right >= columns.length || (left === right && top === bottom)) return null;
    for (let r = top; r <= bottom; r++) for (let c = left; c <= right; c++) {
      const i = r * columns.length + c;
      if (occupied[i]) return null;
      occupied[i] = 1;
    }
    merges.push({ top, left, bottom, right });
  }
  return { rows, columns, cells, merges };
}
