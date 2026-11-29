import { canEditBoard, PALETTE, updateQuickMenu } from './app';
import { ALIGN_ICONS, GRIP_ICON, ICONS, svg } from './icons';
import { showToast } from './about';
import { onBoardFrame } from './renderer';
import { canCopyCurrentBoard, canTouchElement, deleteSelected, pushHistory, replaceElements, setSelection, state, uid } from './state';
import { RichTextEditor } from './rich-text-editor';
import { clearRunField } from './text-runs';
import { cellKey, changeCells, deleteBands, expandRange, insertBand, mergeCells, moveBands, singleCell, splitCells, type CellRange, type TableAxis, type TableCell, type TableEl } from './table';
import { drawTable, tableLayout } from './table-layout';
import { tableTextLines } from './table-text';

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '') {
  const el = document.createElement(tag);
  el.className = cls;
  return el;
}
function button(label: string, title: string, click: () => void) {
  const el = node('button');
  el.type = 'button';
  el.textContent = label;
  el.title = title;
  el.setAttribute('aria-label', title);
  el.addEventListener('pointerdown', e => e.preventDefault());
  el.onclick = click;
  return el;
}
const bound = (value: number, count: number) => Math.max(0, Math.min(value, count - 1));
export function fitTableText(table: TableEl, range: CellRange): TableEl {
  const layout = tableLayout(table), rows = table.rows.slice();
  for (let r = range.top; r <= range.bottom; r++) for (let c = range.left; c <= range.right; c++) {
    const cell = table.cells[cellKey(table, r, c)];
    if (!cell?.text) continue;
    const m = expandRange(table, singleCell(r, c));
    const box = layout.rect(m), size = cell.size || 16;
    const lines = tableTextLines(cell, cell.vertical ? Infinity : Math.max(1, box.w - 16));
    const needed = cell.vertical ? lines.reduce((w,line) => Math.max(w,line.width), 0) : lines.length * size * 1.25;
    const extra = needed + 16 - box.h;
    if (extra > 0) rows[m.bottom] = { ...rows[m.bottom], size: Math.max(rows[m.bottom].size, table.rows[m.bottom].size + extra) };
  }
  return { ...table, rows };
}

export let tableUI: TableUI;
export function initTableUI(canvas: HTMLCanvasElement) {
  tableUI = new TableUI(canvas);
}

export class TableUI {
  private id = '';
  private anchor = singleCell(0, 0);
  private focus = singleCell(0, 0);
  private selection = singleCell(0, 0);
  private drag: number | null = null;
  private resize: { axis: TableAxis; index: number; start: number; size: number; changed: boolean } | null = null;
  private editor: RichTextEditor | null = null;
  private editAddress: [string, string] | null = null;
  private layer = node('div', 'table-ui');
  private outline = node('div', 'table-range');
  private current = node('div', 'table-current');
  private menuControls: HTMLElement[];
  private moreButton = button('⋯', 'Действия с диапазоном', () => this.menu('actions'));
  private mergeButton: HTMLButtonElement;
  private splitButton: HTMLButtonElement;
  private popup = node('div', 'table-popup');
  private controls: HTMLButtonElement[] = [];
  private dropLine = node('div', 'table-drop-line');
  private dragPreview = node('canvas', 'table-drag-preview');
  private popupKind = '';
  private popupTable: TableEl | null = null;
  private face = node('select');
  private pointSize = node('select');
  private boldButton = button('B', 'Полужирный текст', () => this.toggleBold());
  private colorButton = button('', 'Цвет ячеек и текста', () => this.menu('color'));
  private colorTarget: 'fill' | 'background' | 'color' | 'border' = 'fill';

  constructor(private canvas: HTMLCanvasElement) {
    const mark = (label: string, title: string, click: () => void) => {
      const el = button(label, title, click);
      el.className = 'table-mark';
      this.controls.push(el);
      this.layer.append(el);
    };
    this.dropLine.hidden = this.dragPreview.hidden = true;
    this.layer.append(this.outline, this.current, this.popup, this.dropLine, this.dragPreview);
    mark('+', 'Вставить строку выше', () => this.insert('rows', this.range.top));
    mark('+', 'Вставить строку ниже', () => this.insert('rows', this.range.bottom + 1));
    mark('+', 'Вставить столбец слева', () => this.insert('columns', this.range.left));
    mark('+', 'Вставить столбец справа', () => this.insert('columns', this.range.right + 1));
    mark('⋮', 'Выделить строки', () => this.extend('rows'));
    mark('⋯', 'Выделить столбцы', () => this.extend('columns'));
    mark('', 'Выделить таблицу', () => this.clear());
    const grip = this.controls.at(-1)!;
    grip.innerHTML = GRIP_ICON;
    grip.classList.add('table-grip');
    this.bindBandGrip(this.controls[4], 'rows');
    this.bindBandGrip(this.controls[5], 'columns');
    this.bindGrip(grip);
    const iconButton = (title: string, icon: string, action: () => void) => {
      const el = button('', title, action);
      el.innerHTML = svg(icon);
      return el;
    };
    const addRow = iconButton('Добавить строку вниз', '<rect x="3" y="4" width="18" height="7" rx="1"/><path d="M12 14v7m-3.5-3.5h7"/>',
      () => { const table = this.table; if (table) this.insert('rows', table.rows.length); });
    const addColumn = iconButton('Добавить столбец справа', '<rect x="3" y="3" width="7" height="18" rx="1"/><path d="M13 12h8m-4-4v8"/>',
      () => { const table = this.table; if (table) this.insert('columns', table.columns.length); });
    this.mergeButton = iconButton('Объединить ячейки', '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="m7 9 3 3-3 3m10-6-3 3 3 3"/>',
      () => this.changeMerge(mergeCells));
    this.splitButton = iconButton('Разделить ячейки', '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M12 5v14m-5-9-2 2 2 2m10-4 2 2-2 2"/>',
      () => this.changeMerge(splitCells));
    const setup = (el: HTMLSelectElement, label: string, values: string[], change: (v:string) => void) => {
      el.setAttribute('aria-label', label);
      el.title = label;
      el.add(new Option('Разные', ''));
      el.options[0].disabled = true;
      for (const value of values) el.add(new Option(value,value));
      el.onchange = () => change(el.value);
    };
    setup(this.face, 'Шрифт ячеек', ['Inter','Arial','Georgia','Verdana'], v => this.format('font',v));
    setup(this.pointSize, 'Размер текста ячеек', ['12','14','16','18','20','24','32','48','64'], v => this.format('size',Number(v)));
    this.boldButton.classList.add('table-bold');
    this.colorButton.classList.add('table-color');
    const format = button('', 'Оформление текста', () => this.menu('text'));
    format.innerHTML = ALIGN_ICONS.left;
    const list = button('', 'Маркированный список в ячейках', () => {
      const t = this.table;
      if (t) this.format('list', t.cells[cellKey(t,this.range.top,this.range.left)]?.list === 'bullet' ? undefined : 'bullet');
    });
    list.innerHTML = ICONS.list;
    for (const el of [addRow, addColumn, this.mergeButton, this.splitButton, this.colorButton, this.boldButton, format, list, this.moreButton]) {
      el.classList.add('qm-btn');
    }
    this.menuControls = [addRow, addColumn, this.mergeButton, this.splitButton, this.colorButton, this.face, this.boldButton, format, list, this.pointSize];
    this.layer.hidden = this.popup.hidden = true;
    document.body.append(this.layer);
    onBoardFrame(() => this.draw());
    document.addEventListener('pointerdown', e => {
      if (!this.layer.contains(e.target as Node) && !(e.target instanceof Element && e.target.closest('#quick-menu'))) {
        this.closeEditor(true);
        this.popup.hidden = true;
      }
    }, true);
  }

  mountQuickMenu(menu: HTMLElement, table: TableEl) {
    if (!canEditBoard() || !canTouchElement(table)) return false;
    if (table.locked) { menu.append(this.moreButton); return true; }
    const range = this.range;
    const mergedCell = table.merges.some(m => m.top === range.top && m.bottom === range.bottom &&
      m.left === range.left && m.right === range.right);
    const singleCell = range.top === range.bottom && range.left === range.right;
    this.mergeButton.hidden = singleCell || mergedCell;
    this.splitButton.hidden = !mergedCell;
    this.syncToolbar(table);
    menu.append(...this.menuControls, this.moreButton);
    return true;
  }

  private changeMerge(operation: typeof mergeCells) {
    this.closeEditor(true);
    const table = this.table;
    if (table && this.allowed(table)) this.write(operation(table, this.range));
  }

  private toggleBold() {
    const t = this.table;
    if (t) this.format('bold', this.editor ? !this.editor.styles().every(s => s.bold) : !t.cells[cellKey(t,this.range.top,this.range.left)]?.bold);
  }

  private toolbarState: { table: TableEl; range: CellRange } | null = null;
  private syncToolbar(t: TableEl) {
    const r = this.range;
    if (this.toolbarState?.table === t && this.toolbarState.range === r) return;
    this.toolbarState = {table:t,range:r};
    const base = t.cells[cellKey(t,r.top,r.left)] ?? {text:''};
    let font = base.font ?? 'Inter', size = String(base.size ?? 16), bold = String(!!base.bold), fill = base.fill ?? '#ffffff';
    for (let row = r.top; row <= r.bottom; row++) for (let col = r.left; col <= r.right; col++) {
      const cell = t.cells[cellKey(t,row,col)];
      if ((cell?.font ?? 'Inter') !== font) font = '';
      if (String(cell?.size ?? 16) !== size) size = '';
      if (String(!!cell?.bold) !== bold) bold = 'mixed';
      if ((cell?.fill ?? '#ffffff') !== fill) fill = '';
    }
    for (const [el,value] of [[this.face,font],[this.pointSize,size]] as const) {
      if (value && !Array.from(el.options).some(o => o.value === value)) el.add(new Option(value,value));
      el.value = value;
    }
    this.boldButton.setAttribute('aria-pressed',bold);
    this.colorButton.style.setProperty('--cell-fill',fill || 'linear-gradient(135deg,#fff 48%,#78818f 50%,#d6dce4 52%)');
  }

  private bindBandGrip(grip: HTMLButtonElement, axis: TableAxis) {
    grip.classList.add('table-grip');
    let drag: { x: number; y: number; table: TableEl; first: number; last: number; boundary: number; moved: boolean } | null = null;
    grip.onpointerdown = e => {
      const table = this.table;
      if (!table || !this.allowed(table) || e.button !== 0) return;
      this.closeEditor(true);
      const current = this.table;
      if (!current) return;
      const selection = expandRange(current, axis === 'rows'
        ? { ...this.range, left: 0, right: current.columns.length - 1 }
        : { ...this.range, top: 0, bottom: current.rows.length - 1 });
      drag = { x: e.clientX, y: e.clientY, table: current,
        first: axis === 'rows' ? selection.top : selection.left,
        last: axis === 'rows' ? selection.bottom : selection.right, boundary: -1, moved: false };
      grip.setPointerCapture(e.pointerId);
      e.preventDefault();
    };
    grip.onpointermove = e => {
      if (!drag || !grip.hasPointerCapture(e.pointerId)) return;
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 3 && !drag.moved) return;
      const firstMove = !drag.moved;
      drag.moved = true;
      const t = this.table;
      if (!t || t !== drag.table || !this.allowed(t)) { this.dropLine.hidden = this.dragPreview.hidden = true; return; }
      if (firstMove) {
        const selected = axis === 'rows'
          ? { top: drag.first, bottom: drag.last, left: 0, right: t.columns.length - 1 }
          : { top: 0, bottom: t.rows.length - 1, left: drag.first, right: drag.last };
        const box = tableLayout(t).rect(selected);
        const scale = Math.min(state.camera.zoom, 500 / box.w, 220 / box.h);
        const ratio = window.devicePixelRatio || 1;
        this.dragPreview.width = Math.ceil(box.w * scale * ratio);
        this.dragPreview.height = Math.ceil(box.h * scale * ratio);
        this.dragPreview.style.width = box.w * scale + 'px';
        this.dragPreview.style.height = box.h * scale + 'px';
        const ctx = this.dragPreview.getContext('2d');
        if (ctx) {
          ctx.scale(scale * ratio, scale * ratio);
          ctx.translate(-box.x, -box.y);
          drawTable(ctx, t);
        }
      }
      this.dragPreview.hidden = false;
      this.dragPreview.style.left = e.clientX + 14 + 'px';
      this.dragPreview.style.top = e.clientY + 14 + 'px';
      const layout = tableLayout(t), edges = axis === 'rows' ? layout.ys : layout.xs;
      const canvas = this.canvas.getBoundingClientRect(), camera = state.camera;
      const point = axis === 'rows' ? (e.clientY - canvas.top) / camera.zoom + camera.y : (e.clientX - canvas.left) / camera.zoom + camera.x;
      let boundary = 0;
      while (boundary < edges.length - 1 && point > (edges[boundary] + edges[boundary + 1]) / 2) boundary++;
      drag.boundary = boundary;
      const valid = moveBands(t, axis, drag.first, drag.last, boundary) !== t;
      this.dropLine.hidden = !valid;
      if (!valid) return;
      const x = (layout.xs[0] - camera.x) * camera.zoom + canvas.left;
      const y = (layout.ys[0] - camera.y) * camera.zoom + canvas.top;
      this.dropLine.style.left = (axis === 'rows' ? x : (edges[boundary] - camera.x) * camera.zoom + canvas.left) + 'px';
      this.dropLine.style.top = (axis === 'rows' ? (edges[boundary] - camera.y) * camera.zoom + canvas.top : y) + 'px';
      this.dropLine.style.width = (axis === 'rows' ? (layout.xs.at(-1)! - t.x) * camera.zoom : 3) + 'px';
      this.dropLine.style.height = (axis === 'rows' ? 3 : (layout.ys.at(-1)! - t.y) * camera.zoom) + 'px';
    };
    grip.onpointerup = () => {
      this.dropLine.hidden = this.dragPreview.hidden = true;
      if (!drag?.moved || drag.boundary < 0) return;
      const t = this.table;
      if (!t || t !== drag.table || !this.allowed(t)) return;
      const next = moveBands(t, axis, drag.first, drag.last, drag.boundary);
      if (next === t) return;
      const first = drag.boundary > drag.last ? drag.boundary - (drag.last - drag.first + 1) : drag.boundary;
      const last = first + drag.last - drag.first;
      this.write(next);
      this.activate(next, axis === 'rows'
        ? { top: first, bottom: last, left: 0, right: next.columns.length - 1 }
        : { top: 0, bottom: next.rows.length - 1, left: first, right: last });
    };
    grip.onpointercancel = () => { this.dropLine.hidden = this.dragPreview.hidden = true; drag = null; };
    grip.addEventListener('click', e => {
      if (drag?.moved) { e.preventDefault(); e.stopImmediatePropagation(); }
      drag = null;
    }, true);
  }

  private bindGrip(grip: HTMLButtonElement) {
    grip.classList.add('table-grip');
    let start: { x: number; y: number; table: TableEl; moved: boolean } | null = null;
    grip.onpointerdown = e => {
      const table = this.table;
      if (!table || !this.allowed(table) || e.button !== 0) return;
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      start = { x: e.clientX, y: e.clientY, table, moved: false };
    };
    grip.onpointermove = e => {
      if (!start || !grip.hasPointerCapture(e.pointerId)) return;
      const t = this.table;
      if (!t || !this.allowed(t)) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (!start.moved && Math.hypot(dx,dy) < 3) return;
      if (!start.moved) pushHistory(state.board.elements);
      start.moved = true;
      const next = { ...t, x: start.table.x + dx / state.camera.zoom, y: start.table.y + dy / state.camera.zoom };
      replaceElements(state.board.elements.map(el => el.id === t.id ? next : el));
      this.draw();
    };
    grip.addEventListener('click', e => {
      if (start?.moved) { e.preventDefault(); e.stopImmediatePropagation(); }
      start = null;
    }, true);
    grip.onlostpointercapture = () => {
      if (start && !start.moved) start = null;
    };
  }
  get range() { return this.selection; }
  get table(): TableEl | null {
    if (state.tool !== 'select' || state.view !== 'board' || state.selection.size !== 1 || !state.selection.has(this.id)) return null;
    const t = state.board.elements.find(e => e.id === this.id);
    return t?.type === 'table' ? t : null;
  }
  private allowed(t: TableEl) { return canEditBoard() && canTouchElement(t) && !t.locked; }
  write(t: TableEl | null) {
    const current = this.table;
    if (!current || !this.allowed(current)) return;
    if (!t) { if (deleteSelected()) this.clear(); return; }
    if (t === current) return;
    pushHistory(state.board.elements);
    replaceElements(state.board.elements.map(el => el.id === current.id ? t : el));
    this.draw();
  }
  activate(t: TableEl, range = singleCell(0, 0)) {
    this.popup.hidden = true;
    this.id = t.id;
    if (!state.selection.has(t.id) || state.selection.size !== 1) setSelection([t.id]);
    this.anchor = singleCell(range.top, range.left);
    this.focus = singleCell(range.bottom, range.right);
    this.select(t, range);
  }
  clear() {
    this.closeEditor(true);
    this.id = '';
    this.drag = null;
    this.resize = null;
    this.dropLine.hidden = this.dragPreview.hidden = true;
    this.popup.hidden = this.layer.hidden = true;
    updateQuickMenu();
  }
  private select(t: TableEl, range: CellRange) {
    this.selection = expandRange(t, range);
    updateQuickMenu();
    this.draw();
  }
  private extend(axis: TableAxis) {
    const t = this.table;
    if (!t) return;
    this.activate(t, axis === 'rows' ? { ...this.range, left: 0, right: t.columns.length - 1 } : { ...this.range, top: 0, bottom: t.rows.length - 1 });
  }
  private extendTo(t: TableEl, at: CellRange) {
    this.focus = at;
    this.select(t, { top: Math.min(this.anchor.top, at.top), bottom: Math.max(this.anchor.top, at.top),
      left: Math.min(this.anchor.left, at.left), right: Math.max(this.anchor.left, at.left) });
  }
  pointer(t: TableEl, x: number, y: number, e: PointerEvent) {
    const layout = tableLayout(t);
    const at = layout.locate(x, y);
    const pad = 4 / state.camera.zoom;
    if (!at || Math.min(x - t.x, y - t.y, layout.xs.at(-1)! - x, layout.ys.at(-1)! - y) < pad) {
      this.clear();
      return false;
    }
    if (this.table?.id === t.id && this.allowed(t)) {
      for (const axis of ['rows', 'columns'] as const) {
        const edges = axis === 'rows' ? layout.ys : layout.xs, p = axis === 'rows' ? y : x;
        const index = edges.findIndex((v, i) => i > 0 && i < edges.length - 1 && Math.abs(p - v) < pad) - 1;
        if (index >= 0) {
          this.drag = e.pointerId;
          this.resize = { axis, index, start: p, size: t[axis][index].size, changed: false };
          return true;
        }
      }
    }
    if (e.shiftKey && this.table?.id === t.id) this.extendTo(t, at);
    else this.activate(t, at);
    this.drag = e.pointerId;
    return true;
  }
  move(pid: number, x: number, y: number) {
    const t = this.table;
    if (this.drag !== pid || !t) return false;
    const g = this.resize;
    if (g && this.allowed(t)) {
      const size = Math.max(24, g.size + (g.axis === 'rows' ? y : x) - g.start);
      if (size !== t[g.axis][g.index]?.size) {
        if (!g.changed) pushHistory(state.board.elements);
        g.changed = true;
        const bands = t[g.axis].map((b, i) => i === g.index ? { ...b, size } : b);
        replaceElements(state.board.elements.map(el => el.id === t.id ? { ...t, [g.axis]: bands } : el));
      }
    } else {
      const layout = tableLayout(t);
      const at = layout.locate(Math.min(Math.max(x, t.x), layout.xs.at(-1)! - 0.001), Math.min(Math.max(y, t.y), layout.ys.at(-1)! - 0.001));
      if (at) this.extendTo(t, at);
    }
    return true;
  }
  up(pid: number) { if (this.drag === pid) { this.drag = null; this.resize = null; } }
  context(t: TableEl, x: number, y: number) {
    const at = tableLayout(t).locate(x, y);
    if (!at) return false;
    const r = this.range;
    if (this.table?.id !== t.id || at.top < r.top || at.top > r.bottom || at.left < r.left || at.left > r.right) this.activate(t, at);
    this.menu('actions');
    return true;
  }
  private insert(axis: TableAxis, index: number) {
    this.closeEditor(true);
    const t = this.table;
    if (!t || !this.allowed(t)) return;
    try {
      const next = insertBand(t, axis, index, uid());
      this.write(next);
      this.activate(next, singleCell(axis === 'rows' ? index : this.range.top, axis === 'columns' ? index : this.range.left));
    } catch { showToast('Достигнут предельный размер таблицы'); }
  }
  private remove(axis: TableAxis) {
    const t = this.table;
    if (!t) return;
    const r = this.range;
    const next = deleteBands(t, axis, axis === 'rows' ? r.top : r.left, axis === 'rows' ? r.bottom : r.right);
    this.write(next);
    if (next) this.activate(next, singleCell(bound(r.top, next.rows.length), bound(r.left, next.columns.length)));
  }
  private format<K extends keyof TableCell>(key: K, value: TableCell[K]) {
    const t = this.table;
    if (!t || !this.allowed(t)) return;
    this.popup.hidden = true;
    if (this.editor && (key === 'bold' || key === 'italic' || key === 'color' || key === 'background')) {
      this.editor.format(key, typeof value === 'boolean' || typeof value === 'string' ? value : '', key === 'background');
      this.editor.focus();
      return;
    }
    this.write(fitTableText(changeCells(t, this.range, cell => {
      const next = { ...cell, [key]: value };
      if (value === undefined) delete next[key];
      if (key === 'color' || key === 'background' || key === 'bold' || key === 'italic') next.runs = clearRunField(cell.runs, key, cell.text.length);
      return next;
    }), this.range));
  }
  private menu(kind: string) {
    const t = this.table;
    if (!t || !canEditBoard() || !canTouchElement(t)) return;
    this.popupKind = kind;
    this.popupTable = t;
    this.popup.replaceChildren();
    this.popup.hidden = false;
    const b = (title: string, run: () => void) => this.popup.append(button(title, title, run));
    const r = this.range;
    const first = t.cells[cellKey(t, r.top, r.left)] ?? { text: '' };
    const mixed = (key: keyof TableCell) => {
      for (let row = r.top; row <= r.bottom; row++) for (let col = r.left; col <= r.right; col++) {
        if (t.cells[cellKey(t,row,col)]?.[key] !== first[key]) return true;
      }
      return false;
    };
    if (t.locked) {
      b('Разблокировать таблицу', () => {
        if (this.table !== t || !canEditBoard() || !canTouchElement(t)) return;
        const { locked: _locked, ...next } = t;
        pushHistory(state.board.elements);
        replaceElements(state.board.elements.map(el => el.id === t.id ? next : el), t.id);
        this.popup.hidden = true;
        this.draw();
      });
    } else if (kind === 'actions') {
      b('Заблокировать таблицу', () => { const current = this.table; if (current) this.write({ ...current, locked: true }); });
      b('Вставить строку выше', () => this.insert('rows', r.top));
      b('Вставить строку ниже', () => this.insert('rows', r.bottom + 1));
      b('Вставить столбец слева', () => this.insert('columns', r.left));
      b('Вставить столбец справа', () => this.insert('columns', r.right + 1));
      b('Удалить строки', () => this.remove('rows'));
      b('Удалить столбцы', () => this.remove('columns'));
      b('Цвет границ', () => { this.colorTarget = 'border'; this.menu('color'); });
      const radius = node('input'), radiusLabel = node('label');
      radius.type = 'number'; radius.min = '0'; radius.max = '240'; radius.value = String(t.radius ?? 0);
      radiusLabel.textContent = 'Радиус углов';
      radiusLabel.append(radius);
      radius.onchange = () => { const current = this.table; if (current && radius.validity.valid) this.write({ ...current, radius: radius.valueAsNumber || 0 }); };
      this.popup.append(radiusLabel);
      b('Выделить таблицу', () => this.clear());
    } else if (kind === 'color') {
      const target = (label: string, key: typeof this.colorTarget, active: boolean) => {
        const el = button(label, label, () => { this.colorTarget = key; this.menu('color'); });
        el.setAttribute('aria-pressed', String(active));
        this.popup.append(el);
      };
      const text = this.colorTarget === 'color' || this.colorTarget === 'background';
      target('Ячейка', 'fill', this.colorTarget === 'fill');
      target('Текст', 'color', text);
      if (text) { target('Цвет текста', 'color', this.colorTarget === 'color'); target('Выделение', 'background', this.colorTarget === 'background'); }
      const swatches = node('div', 'table-swatches');
      if (mixed(this.colorTarget)) { const label = node('span'); label.textContent = 'Разные'; this.popup.append(label); }
      for (const color of PALETTE) {
        const el = button('', color, () => this.format(this.colorTarget, color));
        el.style.backgroundColor = color;
        swatches.append(el);
      }
      this.popup.append(swatches);
      const custom = node('input');
      custom.type = 'color'; custom.title = 'Свой цвет';
      custom.onchange = () => this.format(this.colorTarget, custom.value);
      this.popup.append(custom);
      b('Сбросить цвет', () => this.format(this.colorTarget, undefined));
    } else {
      b('Полужирный', () => this.format('bold', this.editor ? !this.editor.styles().every(s => s.bold) : !first.bold));
      b('Курсив', () => this.format('italic', this.editor ? !this.editor.styles().every(s => s.italic) : !first.italic));
      b('По левому краю', () => this.format('align', 'left'));
      b('По центру', () => this.format('align', 'center'));
      b('По правому краю', () => this.format('align', 'right'));
      b('Сверху', () => this.format('valign', 'top'));
      b('Посередине', () => this.format('valign', 'middle'));
      b('Снизу', () => this.format('valign', 'bottom'));
      b('Вертикальный текст', () => this.format('vertical', !first.vertical));
      b('Маркированный список', () => this.format('list', first.list === 'bullet' ? undefined : 'bullet'));
      b('Нумерованный список', () => this.format('list', first.list === 'number' ? undefined : 'number'));
    }
    this.draw();
  }
  edit(initial?: string) {
    const t = this.table;
    if (!t || !this.allowed(t) || this.editor) return;
    const { top, left } = this.range, cell = t.cells[cellKey(t, top, left)] ?? { text: '' };
    this.activate(t, singleCell(top, left));
    this.editAddress = [t.rows[top].id, t.columns[left].id];
    const rich = new RichTextEditor(initial ?? cell.text, initial === undefined ? cell.runs : undefined,
      () => ({ color: cell.color || '#20242a', bold: cell.bold, italic: cell.italic }), () => {});
    this.editor = rich;
    rich.el.className = 'table-editor';
    rich.el.setAttribute('aria-label', 'Текст ячейки');
    for (const type of ['copy','cut']) rich.el.addEventListener(type, e => {
      if (!canCopyCurrentBoard()) { e.preventDefault(); e.stopPropagation(); }
    });
    rich.el.onkeydown = e => {
      if (e.isComposing) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.code === 'KeyB' || e.code === 'KeyI')) {
        e.preventDefault(); e.stopPropagation();
        const key = e.code === 'KeyB' ? 'bold' : 'italic';
        rich.format(key, !rich.styles().every(s => s[key]));
        return;
      }
      if (e.key === 'Escape' || e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault(); e.stopPropagation();
        this.closeEditor(e.key !== 'Escape');
        if (e.key !== 'Escape') this.navigate(e.key === 'Enter' ? 1 : 0, e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : 0, false, e.key === 'Tab');
      }
    };
    this.layer.append(rich.el);
    this.draw();
    rich.focus();
  }
  closeEditor(save: boolean) {
    const rich = this.editor, address = this.editAddress, t = this.table;
    this.editor = null; this.editAddress = null;
    if (!rich) return;
    rich.el.remove();
    if (!save || !address || !t || !this.allowed(t)) return;
    const row = t.rows.findIndex(b => b.id === address[0]), col = t.columns.findIndex(b => b.id === address[1]);
    if (row < 0 || col < 0) return;
    const range = singleCell(row, col), old = t.cells[cellKey(t, row, col)] ?? { text: '' };
    const cell = { ...old, ...rich.style, text: rich.text };
    if (cell.text === old.text && JSON.stringify(cell.runs) === JSON.stringify(old.runs)
      && cell.color === (old.color || '#20242a') && cell.bold === old.bold && cell.italic === old.italic) return;
    this.write(fitTableText(changeCells(t, range, () => cell), range));
  }
  private navigate(dr: number, dc: number, extend: boolean, wrap = false) {
    const t = this.table;
    if (!t) return;
    const at = expandRange(t, this.focus);
    let r = (dr > 0 ? at.bottom : at.top) + dr, c = (dc > 0 ? at.right : at.left) + dc;
    if (wrap && c >= t.columns.length && r < t.rows.length - 1) { c = 0; r++; }
    if (wrap && c < 0 && r > 0) { c = t.columns.length - 1; r--; }
    const dest = singleCell(bound(r, t.rows.length), bound(c, t.columns.length));
    if (extend) this.extendTo(t, dest); else this.activate(t, dest);
  }
  key(e: KeyboardEvent): boolean {
    const t = this.table;
    if (!t || e.altKey || this.editor) return false;
    if (e.ctrlKey || e.metaKey) {
      if (e.shiftKey || (e.code !== 'KeyB' && e.code !== 'KeyI')) return false;
      const key = e.code === 'KeyB' ? 'bold' : 'italic';
      this.format(key, !t.cells[cellKey(t, this.range.top, this.range.left)]?.[key]);
      return true;
    }
    switch (e.key) {
      case 'Escape': this.clear(); break;
      case 'ArrowDown': this.navigate(1, 0, e.shiftKey); break;
      case 'ArrowUp': this.navigate(-1, 0, e.shiftKey); break;
      case 'ArrowLeft': this.navigate(0, -1, e.shiftKey); break;
      case 'ArrowRight': this.navigate(0, 1, e.shiftKey); break;
      case 'Tab': this.navigate(0, e.shiftKey ? -1 : 1, false, true); break;
      case 'Delete': case 'Backspace': this.write(changeCells(t, this.range, c => ({ ...c, text: '', runs: undefined }))); break;
      case 'Enter': this.edit(); break;
      default: if (e.key.length !== 1) return false; this.edit(e.key);
    }
    return true;
  }
  draw() {
    const t = this.table;
    if (!t) { if (this.id) this.clear(); return; }
    const r = this.range;
    if (r.right >= t.columns.length || r.bottom >= t.rows.length) { this.activate(t); return; }
    if (!this.popup.hidden) {
      if (!canEditBoard() || !canTouchElement(t)) this.popup.hidden = true;
      else if (this.popupTable !== t) { this.menu(this.popupKind); return; }
    }
    const layout = tableLayout(t), cam = state.camera, z = cam.zoom, rect = this.canvas.getBoundingClientRect();
    const sx = (x: number) => (x - cam.x) * z + rect.left;
    const sy = (y: number) => (y - cam.y) * z + rect.top;
    const box = layout.rect(r);
    const frame = (el: HTMLElement, x: number, y: number, w?: number, h?: number) => {
      el.style.left = x + 'px'; el.style.top = y + 'px';
      if (w !== undefined) el.style.width = w + 'px';
      if (h !== undefined) el.style.height = h + 'px';
    };
    this.layer.hidden = false;
    frame(this.outline, sx(box.x), sy(box.y), box.w * z, box.h * z);
    const a = layout.rect(expandRange(t, this.anchor));
    frame(this.current, sx(a.x), sy(a.y), a.w * z, a.h * z);
    const left = sx(t.x) - 16, top = sy(t.y) - 16;
    const x = sx(box.x), y = sy(box.y), w = box.w * z, h = box.h * z;
    const positions = [[left, y], [left, y+h], [x, top], [x+w, top], [left, y+h/2], [x+w/2, top], [left, top]];
    const editable = this.allowed(t);
    if (!editable && this.popupKind !== 'actions') this.popup.hidden = true;
    this.controls.forEach((el, i) => {
      el.hidden = i < 4 && !editable;
      frame(el, positions[i][0], positions[i][1]);
    });
    if (!this.popup.hidden) {
      const menu = document.getElementById('quick-menu')!.getBoundingClientRect();
      frame(this.popup, Math.min(menu.left, window.innerWidth - this.popup.offsetWidth - 8),
        Math.min(menu.bottom + 4, window.innerHeight - this.popup.offsetHeight - 8));
    }
    this.current.dataset.placeholder = !this.editor && r.top === r.bottom && r.left === r.right && !t.cells[cellKey(t, r.top, r.left)]?.text ? 'Напишите что-нибудь' : '';
    this.current.style.fontSize = 16 * z + 'px';
    if (this.editor && this.editAddress) {
      const row = t.rows.findIndex(b => b.id === this.editAddress![0]), col = t.columns.findIndex(b => b.id === this.editAddress![1]);
      if (row < 0 || col < 0 || !this.allowed(t)) { this.closeEditor(false); return; }
      if (row !== r.top || col !== r.left) { this.activate(t, singleCell(row,col)); return; }
      const cell = t.cells[cellKey(t, r.top, r.left)];
      frame(this.editor.el, x + 1, y + 1, Math.max(1, w - 2), Math.max(1, h - 2));
      Object.assign(this.editor.el.style, { padding: 8*z+'px', background: cell?.fill || 'white', fontSize: (cell?.size ?? 16)*z+'px', fontFamily: cell?.font || 'sans-serif', textAlign: cell?.align || 'left' });
    }
  }
}
