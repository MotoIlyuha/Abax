import type { Element } from './types';
import { sanitizeElement } from './file';
import { fromPlane, isPlaneContent, planeById, withPlaneContents } from './coordinate-plane-content';
import { aabbIntersects, aabbUnion, elementAABB, type AABB } from './geom';
import { canCopyCurrentBoard, canManageTrigCircle, deleteSelected, duplicateSelected, insertCopies, selectedElements, state, uid } from './state';

/** Тип данных Доски в системном буфере обмена: копирование между окнами и проектами. */
export const CLIP_MIME = 'application/x-doska-elements';
/** Сдвиг копии от оригинала в пикселях экрана (вставка и Ctrl+D). */
export const COPY_STEP_PX = 24;

interface Clip {
  /** Метка копирования: по ней системный буфер узнаётся как «наш» и продолжает лесенку вставок. */
  key: string;
  pageId: string;
  elements: Element[];
  standalone?: Element[];
  /** Сколько раз уже вставлено. */
  pastes: number;
  /** Вырезано: оригинала больше нет, первая вставка — на его место. */
  cut: boolean;
}

let clip: Clip | null = null;

/** Копирует выделенное в буфер Доски и в системный (data); cut — затем удаляет. false — нечего копировать. */
export function copySelection(data?: DataTransfer | null, cut = false): boolean {
  if (!canCopyCurrentBoard()) return false;
  const ids = withPlaneContents(new Set(selectedElements().map(el => el.id)), state.board.elements);
  const els = state.board.elements.filter(el => ids.has(el.id));
  if (els.length === 0) return false;
  if (cut && !deleteSelected()) return false;
  const standalone = els.flatMap(el => {
    if (!isPlaneContent(el) || ids.has(el.planeId)) return [];
    const projected = fromPlane(el, state.board.elements);
    if (!isPlaneContent(projected)) return [];
    const { planeId: _planeId, ...root } = projected;
    return [root];
  });
  clip = { key: uid(), pageId: state.pageId, elements: structuredClone(els), standalone: structuredClone(standalone), pastes: 0, cut };
  data?.setData(CLIP_MIME, JSON.stringify({ key: clip.key, pageId: clip.pageId, elements: clip.elements, standalone }));
  return true;
}

/** Вырезает выделенное: копирует и удаляет. false — запрещено или нечего вырезать, доска не меняется. */
export function cutSelection(data?: DataTransfer | null): boolean {
  return copySelection(data, true);
}

/** Ctrl+D: копия выделенного со сдвигом на шаг вставки. false — запрещено или нечего дублировать. */
export function duplicateSelection(): boolean {
  if (!canCopyCurrentBoard()) return false;
  const step = COPY_STEP_PX / state.camera.zoom;
  return duplicateSelected(step, step);
}

/** Элементы Доски из системного буфера; скопированные в другом окне становятся текущим буфером. */
function readSystem(data?: DataTransfer | null): Clip | null {
  const raw = data?.getData(CLIP_MIME);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as { key?: string; pageId?: string; elements?: Element[]; standalone?: unknown[] };
    if (clip && p.key === clip.key) return clip;
    if (!Array.isArray(p.elements) || p.elements.length === 0) return null;
    if (!p.elements.every(e => e && typeof e.type === 'string')) return null;
    const elements = p.elements.flatMap(el => {
      if (el.type !== 'math' && el.type !== 'reactionStamp' && el.type !== 'coordinatePlane' && el.type !== 'trigonometricCircle' && !isPlaneContent(el)) return [el];
      if (el.type === 'trigonometricCircle' && !canManageTrigCircle()) return [];
      const clean = sanitizeElement(el);
      return clean ? [clean] : [];
    });
    if (elements.length === 0) return null;
    const standalone = Array.isArray(p.standalone) ? p.standalone.flatMap(raw => {
      const el = sanitizeElement(raw);
      return el && !isPlaneContent(el) && (el.type === 'stroke' || el.type === 'shape' || el.type === 'poly') ? [el] : [];
    }) : undefined;
    clip = { key: p.key || uid(), pageId: p.pageId || '', elements, standalone, pastes: 0, cut: false };
    return clip;
  } catch {
    return null;
  }
}

/** Вставляет элементы из системного буфера; false — там нет элементов Доски. */
export function pasteFromSystem(data: DataTransfer | null | undefined, view: AABB): boolean {
  const c = readSystem(data);
  if (!c) return false;
  pasteClip(c, view);
  return true;
}

/** Вставляет последнее скопированное в этом окне (системный буфер недоступен или в нём не наше). */
export function pasteFromMemory(view: AABB): boolean {
  if (!clip) return false;
  pasteClip(clip, view);
  return true;
}

/**
 * Копия ложится лесенкой со сдвигом от оригинала; на другой странице и после вырезания
 * первая вставка — на то же место. Если оригинал за пределами экрана — вставляем по центру видимой области.
 */
function pasteClip(c: Clip, view: AABB): void {
  const n = c.pastes + (c.pageId === state.pageId && !c.cut ? 1 : 0);
  c.pastes++;
  const step = (COPY_STEP_PX / state.camera.zoom) * n;
  const elements = c.elements.flatMap(el => {
    if (el.type === 'trigonometricCircle' && !canManageTrigCircle()) return [];
    if (!isPlaneContent(el) || planeById(c.elements, el.planeId) || (c.pageId === state.pageId && planeById(state.board.elements, el.planeId))) return [el];
    const root = c.standalone?.find(item => item.id === el.id && item.type === el.type);
    return root ? [root] : [];
  });
  const roots = elements.filter(el => !isPlaneContent(el) || !planeById(elements, el.planeId));
  if (!roots.length) return;
  const bb = roots.map(el => elementAABB(fromPlane(el, state.board.elements))).reduce(aabbUnion);
  let dx = step;
  let dy = step;
  if (!aabbIntersects(bb, view)) {
    dx += (view.x0 + view.x1) / 2 - (bb.x0 + bb.x1) / 2;
    dy += (view.y0 + view.y1) / 2 - (bb.y0 + bb.y1) / 2;
  }
  insertCopies(elements, dx, dy);
}
