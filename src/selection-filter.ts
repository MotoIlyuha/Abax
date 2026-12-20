import { shapeHoldsText } from './geom';
import { plural } from './history-diff';
import { ICONS, TOOL_ICONS } from './icons';
import { isLineShape } from './line';
import { hasBaseSides } from './solid';
import type { Element, ImageEl, ShapeEl } from './types';

/** Тип объекта в фильтре множественного выделения (`shape` объединяет все плоские фигуры, линии и стрелки). */
export type SelectionFilterType =
  | 'shape'
  | 'text'
  | 'stikyNote'
  | 'stroke'
  | 'poly'
  | 'image'
  | 'page'
  | 'math'
  | 'coordinatePlane'
  | 'trigonometricCircle'
  | 'solid'
  | 'table'
  | 'task';

export interface SelectionFilterMeta {
  label: string;
  icon: string;
}

export interface SelectionFilterGroup {
  type: SelectionFilterType;
  label: string;
  icon: string;
  ids: string[];
  count: number;
}

const FILTER_META: Record<SelectionFilterType, SelectionFilterMeta> = {
  shape: { label: 'Фигура', icon: TOOL_ICONS.rect },
  text: { label: 'Текст', icon: TOOL_ICONS.text },
  stikyNote: { label: 'Липкий стикер', icon: TOOL_ICONS.stikyNote },
  stroke: { label: 'Рисунок', icon: TOOL_ICONS.pen },
  poly: { label: 'Многоугольник', icon: TOOL_ICONS.poly },
  image: { label: 'Изображение', icon: ICONS.image },
  page: { label: 'Страница на холсте', icon: ICONS.pages },
  math: { label: 'Формула', icon: TOOL_ICONS.handwrittenMath },
  coordinatePlane: { label: 'Координатная плоскость', icon: TOOL_ICONS.coordinatePlane },
  trigonometricCircle: { label: 'Тригонометрическая окружность', icon: TOOL_ICONS.trigonometricCircle },
  solid: { label: 'Объёмная фигура', icon: TOOL_ICONS.cube },
  table: { label: 'Таблица', icon: TOOL_ICONS.table },
  task: { label: 'Задание', icon: TOOL_ICONS.task },
};

/** Определяет группу типа для фильтра выделения; штампы реакций не участвуют в меню. */
export function selectionFilterType(el: Element): SelectionFilterType | null {
  switch (el.type) {
    case 'reactionStamp':
      return null;
    case 'image':
      return el.page ? 'page' : 'image';
    default:
      return el.type;
  }
}

export function selectionFilterMeta(type: SelectionFilterType): SelectionFilterMeta {
  return FILTER_META[type];
}

/** Склонение количества выделенных объектов: «2 объекта», «5 объектов». */
export function formatSelectionCount(count: number): string {
  return `${count} ${plural(count, ['объект', 'объекта', 'объектов'])}`;
}

/** Группирует элементы выделения по типам фильтра в порядке первого появления. */
export function groupSelectionByType(elements: readonly Element[]): SelectionFilterGroup[] {
  const groups = new Map<SelectionFilterType, SelectionFilterGroup>();
  for (const el of elements) {
    const type = selectionFilterType(el);
    if (!type) continue;
    const existing = groups.get(type);
    if (existing) {
      existing.ids.push(el.id);
      existing.count += 1;
    } else {
      const meta = FILTER_META[type];
      groups.set(type, { type, label: meta.label, icon: meta.icon, ids: [el.id], count: 1 });
    }
  }
  return [...groups.values()];
}

/**
 * Переключает участие типа в наборе активных типов фильтра.
 * Последний оставшийся тип снять нельзя, чтобы выделение не опустело.
 */
export function toggleFilterType(
  active: ReadonlySet<SelectionFilterType>,
  type: SelectionFilterType,
): Set<SelectionFilterType> {
  const next = new Set(active);
  if (next.has(type)) {
    if (next.size <= 1) return next;
    next.delete(type);
  } else {
    next.add(type);
  }
  return next;
}

/** Возвращает id элементов из пула, относящихся к выбранным типам. */
export function filterPoolIds(
  pool: readonly SelectionFilterGroup[],
  active: ReadonlySet<SelectionFilterType>,
  existingIds?: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  for (const group of pool) {
    if (!active.has(group.type)) continue;
    for (const id of group.ids) {
      if (!existingIds || existingIds.has(id)) out.push(id);
    }
  }
  return out;
}

// ----- Возможности элементов для пересечения инструментов при множественном выделении -----

export function supportsStyleColor(el: Element, canManageTrig: boolean): boolean {
  if (el.type === 'task' || el.type === 'table' || el.type === 'reactionStamp') return false;
  if (el.type === 'coordinatePlane') return !el.locked;
  if (el.type === 'trigonometricCircle') return !el.locked && canManageTrig;
  return true;
}

export function supportsStyleWidth(el: Element, canManageTrig: boolean): boolean {
  return (
    el.type === 'stroke' ||
    el.type === 'shape' ||
    el.type === 'poly' ||
    el.type === 'solid' ||
    el.type === 'image' ||
    (el.type === 'coordinatePlane' && !el.locked) ||
    (el.type === 'trigonometricCircle' && !el.locked && canManageTrig)
  );
}

export function supportsStyleOpacity(el: Element): boolean {
  return (
    el.type === 'stroke' ||
    el.type === 'shape' ||
    el.type === 'poly' ||
    el.type === 'solid' ||
    el.type === 'text' ||
    el.type === 'math' ||
    el.type === 'image'
  );
}

export function supportsStyleFill(el: Element): el is ShapeEl {
  return el.type === 'shape' && el.shape !== 'line';
}

export function supportsCornerRadius(el: Element): el is ShapeEl | ImageEl {
  return el.type === 'image' || (el.type === 'shape' && el.shape === 'rect');
}

export function supportsBorderRemoval(el: Element, canManageTrig: boolean): boolean {
  return (
    el.type === 'image' ||
    el.type === 'shape' ||
    (el.type === 'coordinatePlane' && !el.locked) ||
    (el.type === 'trigonometricCircle' && !el.locked && canManageTrig)
  );
}

export function supportsTextFormat(el: Element, editingId?: string): boolean {
  return el.type === 'text' || (shapeHoldsText(el) && (!!el.text || editingId === el.id));
}

export function supportsTextSize(el: Element, editingId?: string): boolean {
  return supportsTextFormat(el, editingId);
}

export function supportsTextAlign(el: Element, editingId?: string): boolean {
  return el.type === 'text' || el.type === 'stikyNote' || (shapeHoldsText(el) && (!!el.text || editingId === el.id));
}

export function supportsTextVAlign(el: Element, editingId?: string): boolean {
  return el.type === 'stikyNote' || (shapeHoldsText(el) && (!!el.text || editingId === el.id));
}

export function supportsTextLayout(el: Element): boolean {
  return el.type === 'text' || el.type === 'stikyNote' || shapeHoldsText(el);
}

export function supportsSolidSides(el: Element): boolean {
  return el.type === 'solid' && hasBaseSides(el.solid);
}

export interface SelectionCapabilities {
  color: boolean;
  width: boolean;
  opacity: boolean;
  fill: boolean;
  radius: boolean;
  borderRemoval: boolean;
  lineStyle: boolean;
  textFormat: boolean;
  textSize: boolean;
  textAlign: boolean;
  textVAlign: boolean;
  textLayout: boolean;
  allShapesWithText: boolean;
  allSticky: boolean;
  allImages: boolean;
  solidSides: boolean;
}

/** Общие возможности выделенных элементов (пересечение через `.every`). */
export function selectionCapabilities(
  els: readonly Element[],
  opts: { canManageTrig: boolean; editingId?: string },
): SelectionCapabilities {
  const nonEmpty = els.length > 0;
  const { canManageTrig, editingId } = opts;
  const allSticky = nonEmpty && els.every((e) => e.type === 'stikyNote');
  return {
    color: nonEmpty && (allSticky || els.every((e) => e.type !== 'stikyNote' && supportsStyleColor(e, canManageTrig))),
    width: nonEmpty && els.every((e) => supportsStyleWidth(e, canManageTrig)),
    opacity: nonEmpty && els.every(supportsStyleOpacity),
    fill: nonEmpty && els.every(supportsStyleFill),
    radius: nonEmpty && els.every(supportsCornerRadius),
    borderRemoval: nonEmpty && els.every((e) => supportsBorderRemoval(e, canManageTrig)),
    lineStyle: nonEmpty && els.every(isLineShape),
    textFormat: nonEmpty && els.every((e) => supportsTextFormat(e, editingId)),
    textSize: nonEmpty && els.every((e) => supportsTextSize(e, editingId)),
    textAlign: nonEmpty && els.every((e) => supportsTextAlign(e, editingId)),
    textVAlign: nonEmpty && els.every((e) => supportsTextVAlign(e, editingId)),
    textLayout: nonEmpty && els.every(supportsTextLayout),
    allShapesWithText: nonEmpty && els.every((e) => shapeHoldsText(e) && (!!e.text || editingId === e.id)),
    allSticky,
    allImages: nonEmpty && els.every((e) => e.type === 'image'),
    solidSides: nonEmpty && els.every(supportsSolidSides),
  };
}
