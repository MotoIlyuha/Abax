import { ICONS } from './icons';
import {
  toolbarConfig,
  toolDef,
  type EntryDrop,
  type EntryRef,
  type ToolbarDivider,
  type ToolbarGroup,
  type ToolbarList,
} from './toolbar';
import { el } from './toolbar-editor-dom';
import type { ToolId } from './types';

/** Доля высоты строки сверху и снизу, где бросок вставляет рядом, а не объединяет в группу. */
const EDGE = 0.3;
const DRAG_THRESHOLD = 4;
const GHOST_OFFSET = 12;
const SCROLL_ZONE = 36;

type MarkMode = 'before' | 'after' | 'into' | 'combine';
export type ToolbarEditorDrop = EntryDrop | { combine: ToolId };
interface Hit {
  drop: ToolbarEditorDrop;
  el: HTMLElement;
  mode: MarkMode;
}

interface Drag {
  ref: EntryRef;
  create?: ToolbarDivider['type'];
  source: HTMLElement;
  pointerId: number;
  /** Где нажали: перетаскивание начинается, когда указатель отойдёт на DRAG_THRESHOLD. */
  x0: number;
  y0: number;
  x: number;
  y: number;
  started: boolean;
  ghost: HTMLElement | null;
  raf: number;
}

function refOfEl(e: Element | null): EntryRef | null {
  if (!(e instanceof HTMLElement)) return null;
  if (e.dataset.tool) return { tool: e.dataset.tool as ToolId };
  if (e.dataset.group) return { group: e.dataset.group };
  if (e.dataset.divider !== undefined) return { divider: Number(e.dataset.divider), inGroup: e.dataset.dividerGroup };
  return null;
}

export function createToolbarEditorDrag(
  root: HTMLElement,
  hooks: {
    start: () => void;
    drop: (ref: EntryRef, drop: ToolbarEditorDrop, create?: ToolbarDivider['type']) => void;
    status: (text?: string) => void;
    groupById: (id: string) => ToolbarGroup | undefined;
  },
) {
  let drag: Drag | null = null;
  let indicator: HTMLElement | null = null;
  let suppressAddClick: HTMLElement | null = null;

  function beginDrag(e: PointerEvent, ref: EntryRef, source: HTMLElement, create?: ToolbarDivider['type']): void {
    if (e.button !== 0 || drag) return;
    if (create) suppressAddClick = null;
    const t = e.target as HTMLElement;
    if (!create && t.closest('input, button')) return;
    // пальцем список прокручивается, а тянут за ручку
    if (!create && e.pointerType === 'touch' && !t.closest('.tbe-grip')) return;
    drag = {
      ref,
      create,
      source,
      pointerId: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      x: e.clientX,
      y: e.clientY,
      started: false,
      ghost: null,
      raf: 0,
    };
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', onDragEnd);
    window.addEventListener('pointercancel', onDragCancel);
  }

  function ghostFor(ref: EntryRef, create?: ToolbarDivider['type']): HTMLElement {
    const g = el('div', 'tbe-ghost');
    const icon = el('span', 'tbe-icon');
    if ('tool' in ref) {
      icon.innerHTML = toolDef(ref.tool).icon;
      g.append(icon, el('span', 'tbe-name', toolDef(ref.tool).title));
    } else if ('divider' in ref) {
      const divider = create ?? (ref.inGroup ? 'separator' : toolbarConfig().dividers?.[ref.divider]?.type);
      g.append(
        el('span', 'tbe-divider-icon'),
        el('span', 'tbe-name', divider === 'island' ? 'Граница островка' : 'Разделитель'),
      );
    } else {
      const group = hooks.groupById(ref.group);
      icon.innerHTML = ICONS.folder;
      g.append(
        icon,
        el('span', 'tbe-name', group?.name ?? ''),
        el('span', 'tbe-group-count', String(group?.tools.length ?? 0)),
      );
    }
    return g;
  }

  function onDragMove(e: PointerEvent): void {
    const d = drag;
    if (!d || e.pointerId !== d.pointerId) return;
    d.x = e.clientX;
    d.y = e.clientY;
    if (!d.started) {
      if (Math.hypot(d.x - d.x0, d.y - d.y0) < DRAG_THRESHOLD) return;
      d.started = true;
      hooks.start();
      if (d.create) suppressAddClick = d.source;
      try {
        d.source.setPointerCapture(d.pointerId);
      } catch {
        /* синтетический pointer */
      }
      d.ghost = ghostFor(d.ref, d.create);
      document.body.appendChild(d.ghost);
      d.source.classList.add('tbe-dragging');
      document.body.classList.add('tbe-grabbing');
      d.raf = requestAnimationFrame(autoScroll);
    }
    e.preventDefault();
    // ярлык — сбоку от курсора, чтобы не закрывать строку, на которую бросают
    d.ghost!.style.left = `${d.x + GHOST_OFFSET}px`;
    d.ghost!.style.top = `${d.y + GHOST_OFFSET}px`;
    updateHit();
  }

  function onDragEnd(e: PointerEvent): void {
    const d = drag;
    if (!d || e.pointerId !== d.pointerId) return;
    d.x = e.clientX;
    d.y = e.clientY;
    const hit = d.started ? hitAt(d.x, d.y) : null;
    endDrag();
    if (!hit) return;
    hooks.drop(d.ref, hit.drop, d.create);
  }

  function onDragCancel(e: PointerEvent): void {
    if (e.pointerId === drag?.pointerId) endDrag();
  }

  function endDrag(): void {
    const d = drag;
    if (!d) return;
    drag = null;
    cancelAnimationFrame(d.raf);
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', onDragEnd);
    window.removeEventListener('pointercancel', onDragCancel);
    d.ghost?.remove();
    d.source.classList.remove('tbe-dragging');
    document.body.classList.remove('tbe-grabbing');
    showMark(null);
    if (d.started) hooks.status();
  }

  /** Куда упадёт перетаскиваемое, если отпустить в точке экрана. */
  function hitAt(x: number, y: number): Hit | null {
    const d = drag;
    if (!d) return null;
    const under = document.elementFromPoint(x, y);
    const listEl = under?.closest<HTMLElement>('.tbe-list');
    if (!under || !listEl || !root.contains(listEl)) return null;
    const list = listEl.dataset.list as ToolbarList;
    const entry = under.closest<HTMLElement>('.tbe-entry');
    if (!entry) {
      if ('divider' in d.ref && list === 'hidden') return null;
      // пустое место списка — в конец
      const entries = listEl.querySelectorAll<HTMLElement>(':scope > .tbe-entry');
      const last = entries[entries.length - 1];
      return { drop: { list, before: null }, el: last ?? listEl, mode: last ? 'after' : 'into' };
    }
    const r = entry.getBoundingClientRect();
    const before = (): Hit => ({ drop: { list, before: refOfEl(entry) }, el: entry, mode: 'before' });
    const after = (): Hit => ({ drop: { list, before: refOfEl(entry.nextElementSibling) }, el: entry, mode: 'after' });
    // группу ставят только между элементами верхнего уровня
    if ('divider' in d.ref && list === 'hidden' && !entry.dataset.group) return null;
    const island =
      d.create === 'island' ||
      ('divider' in d.ref && !d.ref.inGroup && toolbarConfig().dividers?.[d.ref.divider]?.type === 'island');
    if ('group' in d.ref || island || entry.dataset.divider !== undefined) {
      if (island && list === 'hidden') return null;
      return y < r.top + r.height / 2 ? before() : after();
    }
    if (entry.dataset.group) {
      const group = entry.dataset.group;
      const row = under.closest<HTMLElement>('.tbe-group-body .tbe-row');
      if (row) {
        const rr = row.getBoundingClientRect();
        return y < rr.top + rr.height / 2
          ? { drop: { list, group, before: refOfEl(row) }, el: row, mode: 'before' }
          : { drop: { list, group, before: refOfEl(row.nextElementSibling) }, el: row, mode: 'after' };
      }
      // верхний край заголовка — перед группой, остальное — в группу
      const hr = entry.querySelector('.tbe-group-head')!.getBoundingClientRect();
      if (y < hr.top + hr.height * EDGE) return before();
      return { drop: { list, group, before: null }, el: entry, mode: 'into' };
    }
    if ('divider' in d.ref) return y < r.top + r.height / 2 ? before() : after();
    const rel = (y - r.top) / r.height;
    if (rel < EDGE) return before();
    if (rel > 1 - EDGE) return after();
    if (entry.dataset.tool === d.ref.tool) return null;
    return { drop: { combine: entry.dataset.tool as ToolId }, el: entry, mode: 'combine' };
  }

  function updateHit(): void {
    const d = drag;
    if (!d) return;
    const h = hitAt(d.x, d.y);
    showMark(h);
    if (h && 'combine' in h.drop && 'tool' in d.ref) {
      hooks.status(`Отпустите - «${toolDef(d.ref.tool).title}» и «${toolDef(h.drop.combine).title}» станут группой`);
    } else {
      hooks.status();
    }
  }

  /** Линия вставки между строками или подсветка группы/строки, куда упадёт. */
  function showMark(hit: Hit | null): void {
    for (const m of root.querySelectorAll('.tbe-drop-into, .tbe-drop-combine'))
      m.classList.remove('tbe-drop-into', 'tbe-drop-combine');
    if (!hit || hit.mode === 'into' || hit.mode === 'combine') {
      indicator?.remove();
      indicator = null;
      if (hit) hit.el.classList.add(hit.mode === 'into' ? 'tbe-drop-into' : 'tbe-drop-combine');
      return;
    }
    if (!indicator) {
      indicator = el('div', 'tbe-indicator');
      document.body.appendChild(indicator);
    }
    const r = hit.el.getBoundingClientRect();
    const lr = hit.el.closest('.tbe-list')!.getBoundingClientRect();
    // линия — посередине зазора между строками и не выходит за видимую часть списка
    const y = hit.mode === 'before' ? r.top - 2 : r.bottom + 2;
    indicator.hidden = y < lr.top || y > lr.bottom;
    indicator.style.left = `${r.left}px`;
    indicator.style.width = `${r.width}px`;
    indicator.style.top = `${y - 1}px`;
  }

  /** У края списка он сам прокручивается, пока держат перетаскиваемое. */
  function autoScroll(): void {
    const d = drag;
    if (!d) return;
    for (const l of root.querySelectorAll<HTMLElement>('.tbe-list')) {
      const r = l.getBoundingClientRect();
      if (d.x < r.left || d.x > r.right || d.y < r.top - SCROLL_ZONE || d.y > r.bottom + SCROLL_ZONE) continue;
      let v = 0;
      if (d.y < r.top + SCROLL_ZONE) v = -Math.min(1, (r.top + SCROLL_ZONE - d.y) / SCROLL_ZONE) * 12;
      else if (d.y > r.bottom - SCROLL_ZONE) v = Math.min(1, (d.y - r.bottom + SCROLL_ZONE) / SCROLL_ZONE) * 12;
      if (v !== 0) {
        const before = l.scrollTop;
        l.scrollTop += v;
        if (l.scrollTop !== before) updateHit();
      }
    }
    d.raf = requestAnimationFrame(autoScroll);
  }

  return {
    begin: beginDrag,
    cancel: endDrag,
    get active() {
      return drag !== null;
    },
    consumeClick(button: HTMLElement, event: MouseEvent) {
      if (event.detail === 0 || suppressAddClick !== button) return;
      suppressAddClick = null;
      event.stopImmediatePropagation();
    },
  };
}
