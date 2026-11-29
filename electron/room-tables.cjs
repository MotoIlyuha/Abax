// Проверки входящих таблиц и наложение правок для настольного хаба.
const id = /^[\w-]{1,128}$/;
const address = /^[\w-]{1,128}:[\w-]{1,128}$/;
const fields = ['rows', 'columns', 'merges', 'x', 'y', 'radius', 'groupId', 'layerPin', 'locked'];
const list = (a, re) => Array.isArray(a) && a.length <= 100000 && a.every(k => typeof k === 'string' && re.test(k));
function validEdit(e) {
  return !!e && list(e.cells, address) && list(e.rowSizes, id) && list(e.columnSizes, id)
    && Array.isArray(e.fields) && e.fields.length <= fields.length && e.fields.every(k => fields.includes(k));
}
function validTable(t) {
  if (!t || !Array.isArray(t.rows) || !Array.isArray(t.columns) || !t.rows.length || !t.columns.length ||
    t.rows.length * t.columns.length > 100000 || !Number.isFinite(t.x) || !Number.isFinite(t.y) ||
    !t.cells || typeof t.cells !== 'object' || Array.isArray(t.cells) || !Array.isArray(t.merges)) return false;
  const ids = [];
  for (const bands of [t.rows, t.columns]) {
    const seen = new Set();
    for (const b of bands) {
      if (!b || typeof b.id !== 'string' || !id.test(b.id) || seen.has(b.id) || !Number.isFinite(b.size) || b.size <= 0 || b.size > 1e7) return false;
      seen.add(b.id);
    }
    ids.push(seen);
  }
  for (const [key, cell] of Object.entries(t.cells)) {
    const [r,c] = key.split(':');
    if (!address.test(key) || !ids[0].has(r) || !ids[1].has(c) || !cell || typeof cell.text !== 'string') return false;
  }
  const used = new Uint8Array(t.rows.length * t.columns.length);
  for (const m of t.merges) {
    if (!m || ![m.top,m.bottom,m.left,m.right].every(Number.isSafeInteger) || m.top < 0 || m.left < 0 || m.bottom < m.top || m.right < m.left ||
      m.bottom >= t.rows.length || m.right >= t.columns.length || (m.top === m.bottom && m.left === m.right)) return false;
    for (let r = m.top; r <= m.bottom; r++) for (let c = m.left; c <= m.right; c++) {
      const i = r * t.columns.length + c;
      if (used[i]) return false;
      used[i] = 1;
    }
  }
  return true;
}
function applyTableEdit(current, incoming, edit) {
  if (!validEdit(edit) || !validTable(incoming) || !validTable(current)) return null;
  const out = { ...current, cells: { ...current.cells } };
  for (const key of edit.fields) out[key] = incoming[key];
  for (const axis of ['rows', 'columns']) {
    const dirty = new Set(axis === 'rows' ? edit.rowSizes : edit.columnSizes);
    if (!dirty.size) continue;
    const sizes = new Map(incoming[axis].filter(b => dirty.has(b.id)).map(b => [b.id,b.size]));
    out[axis] = out[axis].map(b => sizes.has(b.id) ? { ...b, size: sizes.get(b.id) } : b);
  }
  for (const key of edit.cells) {
    if (incoming.cells[key]) out.cells[key] = incoming.cells[key];
    else delete out.cells[key];
  }
  const rows = new Set(out.rows.map(b => b.id)), cols = new Set(out.columns.map(b => b.id));
  for (const key of Object.keys(out.cells)) {
    const [r,c] = key.split(':');
    if (!rows.has(r) || !cols.has(c)) delete out.cells[key];
  }
  return validTable(out) ? out : null;
}
module.exports = { validTable, validEdit, applyTableEdit };
