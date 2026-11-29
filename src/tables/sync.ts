import type { TableEl } from './model';

const fields = ['rows', 'columns', 'merges', 'x', 'y', 'radius', 'groupId', 'layerPin', 'locked'] as const;
type Field = typeof fields[number];
type SyncTable = TableEl & { layerPin?: 'top' | 'bottom'; locked?: boolean };
export interface TableEdit { cells: string[]; fields: Field[]; rowSizes: string[]; columnSizes: string[] }
export function isTableEdit(value: unknown): value is TableEdit {
  if (!value || typeof value !== 'object') return false;
  const data = value as TableEdit;
  const ids = (a: unknown, cell: boolean) => Array.isArray(a) && a.length <= 100000 && a.every(v => typeof v === 'string' &&
    (cell ? /^[\w-]{1,128}:[\w-]{1,128}$/ : /^[\w-]{1,128}$/).test(v));
  return ids(data.cells, true) && ids(data.rowSizes, false) && ids(data.columnSizes, false) &&
    Array.isArray(data.fields) && data.fields.length <= fields.length && data.fields.every(k => fields.includes(k));
}
export function diffTable(before: SyncTable, after: SyncTable, same: (a: unknown, b: unknown) => boolean): TableEdit {
  const edit: TableEdit = { fields: [], cells: [], rowSizes: [], columnSizes: [] };
  for (const key of fields) {
    if (same(before[key], after[key])) continue;
    if ((key === 'rows' || key === 'columns') && before[key].length === after[key].length &&
        after[key].every((b, i) => before[key][i].id === b.id)) {
      edit[key === 'rows' ? 'rowSizes' : 'columnSizes'] = after[key].filter((b,i) => before[key][i].size !== b.size).map(b => b.id);
    } else edit.fields.push(key);
  }
  for (const k of new Set([...Object.keys(before.cells), ...Object.keys(after.cells)])) {
    if (!same(before.cells[k], after.cells[k])) edit.cells.push(k);
  }
  return edit;
}

/** Изменённые ячейки адресуются по постоянным id, даже если другой участник вставил строку. */
export function applyTableEdit(current: SyncTable, incoming: SyncTable, edit: TableEdit): SyncTable {
  const out = { ...current, cells: { ...current.cells } };
  for (const k of edit.fields) Object.assign(out, { [k]: incoming[k] });
  for (const axis of ['rows','columns'] as const) {
    const dirty = new Set(axis === 'rows' ? edit.rowSizes : edit.columnSizes);
    if (!dirty.size) continue;
    const sizes = new Map(incoming[axis].filter(b => dirty.has(b.id)).map(b => [b.id, b.size]));
    out[axis] = out[axis].map(b => sizes.has(b.id) ? { ...b, size: sizes.get(b.id)! } : b);
  }
  for (const key of edit.cells) {
    if (incoming.cells[key]) out.cells[key] = incoming.cells[key];
    else delete out.cells[key];
  }
  const rows = new Set(out.rows.map(b => b.id)), cols = new Set(out.columns.map(b => b.id));
  for (const key of Object.keys(out.cells)) {
    const [r, c] = key.split(':');
    if (!rows.has(r) || !cols.has(c)) delete out.cells[key];
  }
  return out;
}
