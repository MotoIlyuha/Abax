import { cellKey, changeCells, createTable, intersects, type CellRange, type TableCell, type TableEl, validTableSize } from './table';
import type { TextRun } from './types';
import { normalizeRuns, styledSegments } from './text-runs';
import { sanitizeElement } from './file';

export const RANGE_MIME = 'application/x-abax-table-range';
const limit = () => new RangeError('Диапазон слишком велик для таблицы');
export const wholeTable = (t: TableEl): CellRange => ({ top: 0, left: 0, bottom: t.rows.length - 1, right: t.columns.length - 1 });

/** Поля в кавычках могут содержать табуляции, переносы и удвоенные кавычки. */
export function readTSV(raw: string): string[][] {
  const text = raw.replace(/\r\n?/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false, width = 1;
  const endField = () => {
    row.push(field);
    field = '';
    width = Math.max(width, row.length);
    if (!validTableSize(rows.length + 1, width)) throw limit();
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && (quoted || !field)) {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && ch === '\t') endField();
    else if (!quoted && ch === '\n') { endField(); rows.push(row); row = []; }
    else field += ch;
  }
  if (field || row.length || !rows.length || !text.endsWith('\n')) { endField(); rows.push(row); }
  return rows;
}

function htmlCell(td: HTMLTableCellElement, classes: Map<string, CSSStyleDeclaration>): TableCell {
  const copy = td.cloneNode(true) as HTMLTableCellElement;
  copy.querySelectorAll('script,style,table').forEach(el => el.remove());
  copy.querySelectorAll('br').forEach(el => {
    const next = el.nextSibling;
    if (next?.nodeType === 3) next.textContent = (next.textContent || '').replace(/^\r?\n[ \t]*/, '');
    el.replaceWith('\n');
  });
  const cell: TableCell = { text: (copy.textContent || '').replace(/\r\n?/g, '\n') };
  const styles = [...td.classList].map(k => classes.get(k)).filter((s): s is CSSStyleDeclaration => !!s);
  styles.push(td.style);
  if (td.align === 'left' || td.align === 'center' || td.align === 'right') cell.align = td.align;
  for (const style of styles) {
    if (style.color) cell.color = style.color;
    if (style.backgroundColor) cell.fill = style.backgroundColor;
    if (style.borderColor) cell.border = style.borderTopColor || style.borderColor;
    if (style.fontFamily) cell.font = style.fontFamily.split(',')[0].replace(/["']/g, '').trim();
    if (style.fontSize) cell.size = parseFloat(style.fontSize) * (style.fontSize.endsWith('pt') ? 4/3 : 1);
    if (style.fontWeight) cell.bold = style.fontWeight === 'bold' || Number(style.fontWeight) >= 600;
    if (style.fontStyle) cell.italic = style.fontStyle === 'italic';
    if (style.textDecorationLine.includes('underline')) cell.underline = true;
    if (style.textDecorationLine.includes('line-through')) cell.strike = true;
    if (style.textAlign === 'left' || style.textAlign === 'right' || style.textAlign === 'center') cell.align = style.textAlign;
    if (style.verticalAlign === 'top' || style.verticalAlign === 'middle' || style.verticalAlign === 'bottom') cell.valign = style.verticalAlign;
  }
  const runs: TextRun[] = [];
  const walker = copy.ownerDocument.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parents: HTMLElement[] = [];
    for (let el = n.parentElement; el && el !== copy; el = el.parentElement) parents.push(el);
    const run: TextRun = { n: n.textContent?.length ?? 0 };
    for (const el of parents.reverse()) {
      if (/^(B|STRONG)$/.test(el.tagName)) run.bold = true;
      if (/^(I|EM)$/.test(el.tagName)) run.italic = true;
      if (el.tagName === 'U') run.underline = true;
      if (el.tagName === 'S') run.strike = true;
      for (const st of [...Array.from(el.classList, k => classes.get(k)), el.style]) {
        if (!st) continue;
        if (st.color) run.color = st.color;
        if (st.backgroundColor) run.background = st.backgroundColor;
        if (st.fontWeight) run.bold = st.fontWeight === 'bold' || Number(st.fontWeight) >= 600;
        if (st.fontStyle) run.italic = st.fontStyle === 'italic';
        if (st.textDecorationLine.includes('underline')) run.underline = true;
        if (st.textDecorationLine.includes('line-through')) run.strike = true;
      }
    }
    runs.push(run);
  }
  const rich = normalizeRuns(runs,cell.text.length);
  if (rich) cell.runs = rich;
  return cell;
}
function readHTML(html: string, nextId: () => string): TableEl | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const source = doc.querySelector('table');
  if (!source?.rows.length) return null;
  const height = source.rows.length;
  if (!validTableSize(height, 1)) throw limit();
  const placed: { r: number; c: number; cell: TableCell }[] = [], merges: CellRange[] = [];
  const occupied = new Set<string>();
  const classes = new Map<string, CSSStyleDeclaration>();
  for (const style of doc.querySelectorAll('style')) {
    for (const m of (style.textContent ?? '').matchAll(/\.([\w-]+)\s*\{([^{}]*)\}/g)) {
      const decl = doc.createElement('span').style;
      decl.cssText = m[2];
      classes.set(m[1], decl);
    }
  }
  let width = 0;
  for (let r = 0; r < height; r++) {
    let c = 0;
    for (const td of source.rows[r].cells) {
      while (occupied.has(r + ':' + c)) c++;
      const cols = td.colSpan, rows = Math.min(td.rowSpan || height, height - r);
      width = Math.max(width, c + cols);
      if (!validTableSize(height, width)) throw limit();
      if (cols > 1 || rows > 1) {
        merges.push({ top: r, left: c, bottom: r + rows - 1, right: c + cols - 1 });
        for (let i = r; i < r + rows; i++) for (let j = c; j < c + cols; j++) {
          if (occupied.has(i + ':' + j)) throw new Error('Некорректное объединение в исходной таблице');
          occupied.add(i + ':' + j);
        }
      }
      placed.push({ r, c, cell: htmlCell(td, classes) });
      c += cols;
    }
  }
  if (!width) return null;
  const t = createTable(nextId(), 0, 0, nextId, height, width);
  for (const p of placed) t.cells[cellKey(t, p.r, p.c)] = p.cell;
  t.merges = merges;
  return t;
}

export function readTableClipboard(data: DataTransfer, inside: boolean, nextId: () => string): TableEl | null {
  const own = data.getData(RANGE_MIME);
  if (own) {
    const el = sanitizeElement(JSON.parse(own));
    if (el?.type === 'table') return el;
  }
  const html = data.getData('text/html');
  if (html && /<table[\s>]/i.test(html)) {
    const t = readHTML(html, nextId);
    if (t) {
      // Excel отступает строку HTML после br. Точный видимый текст есть в парном TSV.
      const plain = data.getData('text/plain');
      const values = plain ? readTSV(plain) : [];
      if (values.length === t.rows.length && values.every(row => row.length === t.columns.length)) {
        values.forEach((row, r) => row.forEach((text, c) => {
          const key = cellKey(t, r, c);
          if (t.cells[key]) t.cells[key] = { ...t.cells[key], text };
        }));
      }
      return t;
    }
  }
  const plain = data.getData('text/plain');
  if (!plain || (!inside && !plain.includes('\t'))) return null;
  const rows = readTSV(plain), width = rows.reduce((n, r) => Math.max(n, r.length), 1);
  const t = createTable(nextId(), 0, 0, nextId, rows.length, width);
  rows.forEach((row, r) => row.forEach((text, c) => { if (text) t.cells[cellKey(t, r, c)] = { text }; }));
  return t;
}

export function writeTableClipboard(data: DataTransfer, t: TableEl, range: CellRange, privateRange: boolean) {
  const html = document.createElement('table'), lines: string[] = [];
  const copy: TableEl = { type: 'table', id: t.id, x: 0, y: 0,
    rows: t.rows.slice(range.top, range.bottom + 1), columns: t.columns.slice(range.left, range.right + 1), cells: {}, merges: [] };
  const merged = new Map<string, CellRange>();
  for (const m of t.merges.filter(m => intersects(m, range))) {
    copy.merges.push({ top: m.top - range.top, bottom: m.bottom - range.top, left: m.left - range.left, right: m.right - range.left });
    for (let i = m.top; i <= m.bottom; i++) for (let j = m.left; j <= m.right; j++) merged.set(cellKey(t, i, j), m);
  }
  for (let r = range.top; r <= range.bottom; r++) {
    const tr = html.insertRow(), fields: string[] = [];
    for (let c = range.left; c <= range.right; c++) {
      const key = cellKey(t, r, c), cell = t.cells[key], text = cell?.text ?? '', m = merged.get(key);
      if (cell) copy.cells[key] = cell;
      fields.push(/["\t\n\r]/.test(text) ? '"' + text.replaceAll('"','""') + '"' : text);
      if (m && (r !== m.top || c !== m.left)) continue;
      const td = tr.insertCell();
      if (m) { td.rowSpan = m.bottom - m.top + 1; td.colSpan = m.right - m.left + 1; }
      if (cell) {
        Object.assign(td.style, { color: cell.color || '', backgroundColor: cell.fill || '', fontSize: cell.size ? cell.size + 'px' : '',
          fontFamily: cell.font || '', fontWeight: cell.bold ? 'bold' : '', fontStyle: cell.italic ? 'italic' : '',
          verticalAlign: cell.valign || '', textAlign: cell.align || '', whiteSpace: 'pre-wrap' });
        td.setAttribute('data-sheets-value', JSON.stringify({ '1': 2, '2': text }));
        if (cell.border) td.style.border = '1px solid ' + cell.border;
        for (const seg of styledSegments({ ...cell, color: cell.color || '#20242a' }, 0, text.length)) {
          const span = document.createElement('span');
          span.style.color = seg.style.color;
          span.style.backgroundColor = seg.style.background || cell.background || '';
          span.style.fontWeight = seg.style.bold ? 'bold' : 'normal';
          span.style.fontStyle = seg.style.italic ? 'italic' : 'normal';
          span.style.textDecorationLine = [seg.style.underline && 'underline', seg.style.strike && 'line-through'].filter(Boolean).join(' ');
          text.slice(seg.from,seg.to).split('\n').forEach((part, i) => { if (i) span.append(document.createElement('br')); span.append(part); });
          td.append(span);
        }
        td.setAttribute('style', (td.getAttribute('style') || '') + ';mso-number-format:"\\@";');
        for (const br of td.querySelectorAll('br')) br.setAttribute('style', 'mso-data-placement:same-cell');
      }
    }
    lines.push(fields.join('\t'));
  }
  data.setData('text/plain', lines.join('\r\n'));
  data.setData('text/html', html.outerHTML);
  if (privateRange) data.setData(RANGE_MIME, JSON.stringify(copy));
}

export function pasteRange(t: TableEl, selection: CellRange, source: TableEl, nextId: () => string) {
  const fill = source.rows.length === 1 && source.columns.length === 1;
  const dest = fill ? selection : { ...selection, bottom: selection.top + source.rows.length - 1, right: selection.left + source.columns.length - 1 };
  const height = Math.max(t.rows.length, dest.bottom + 1), width = Math.max(t.columns.length, dest.right + 1);
  if (!validTableSize(height, width)) throw limit();
  for (const m of t.merges) if (intersects(m, dest) && (m.left < dest.left || m.top < dest.top || m.right > dest.right || m.bottom > dest.bottom)) {
    throw new Error('Сначала разделите объединённые ячейки на границе вставки');
  }
  const rows = t.rows.slice(), columns = t.columns.slice();
  while (rows.length < height) rows.push({ id: nextId(), size: rows.at(-1)!.size });
  while (columns.length < width) columns.push({ id: nextId(), size: columns.at(-1)!.size });
  const merges = fill ? t.merges : [...t.merges.filter(m => !intersects(m, dest)), ...source.merges.map(m => ({
    top: m.top + dest.top, bottom: m.bottom + dest.top, left: m.left + dest.left, right: m.right + dest.left,
  }))];
  const covered = new Set<number>();
  if (fill) for (const m of t.merges.filter(m => intersects(m,dest))) {
    for (let r = m.top; r <= m.bottom; r++) for (let c = m.left; c <= m.right; c++) {
      if (r !== m.top || c !== m.left) covered.add(r * width + c);
    }
  }
  const next = changeCells({ ...t, rows, columns, merges }, dest, (cell, r, c) => {
    if (covered.has(r * width + c)) return cell;
    const value = source.cells[cellKey(source, fill ? 0 : r - dest.top, fill ? 0 : c - dest.left)];
    return { ...cell, runs: undefined, ...value, text: value?.text || '' };
  });
  return { next, dest };
}
