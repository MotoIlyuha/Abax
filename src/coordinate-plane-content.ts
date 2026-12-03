import { boardToMath, mathToBoard } from './coordinate-plane';
import type { CoordinatePlaneEl, Element, PolyEl, ShapeEl, StrokeEl } from './types';

export type PlaneContent = (StrokeEl | ShapeEl | PolyEl) & { planeId: string };

export function isPlaneContent(el: Element): el is PlaneContent {
  return (el.type === 'stroke' || el.type === 'shape' || el.type === 'poly') && !!el.planeId;
}

export function planeContains(plane: CoordinatePlaneEl, x: number, y: number): boolean {
  return x >= plane.x && y >= plane.y && x <= plane.x + plane.w && y <= plane.y + plane.h;
}

export function planeAt(
  elements: readonly Element[],
  x: number,
  y: number,
  allowed: (el: Element) => boolean,
): CoordinatePlaneEl | undefined {
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];
    if (el.type === 'coordinatePlane' && planeContains(el, x, y) && allowed(el)) return el;
  }
}

export function planeById(elements: readonly Element[], id?: string): CoordinatePlaneEl | undefined {
  return id ? elements.find((el): el is CoordinatePlaneEl => el.type === 'coordinatePlane' && el.id === id) : undefined;
}

/** Геометрия хранится в математических единицах с Y вниз, чтобы сохранить контракты фигур и штрихов. */
export function transformPlaneContent<T extends StrokeEl | ShapeEl | PolyEl>(
  el: T,
  plane: CoordinatePlaneEl,
  toBoard: boolean,
): T {
  const { scaleX, scaleY } = plane.settings;
  const point = toBoard
    ? ({ x, y }: { x: number; y: number }) => mathToBoard(plane, { x, y: -y })
    : (p: { x: number; y: number }) => {
        const m = boardToMath(plane, p);
        return { x: m.x, y: -m.y };
      };
  const sx = toBoard ? scaleX : 1 / scaleX;
  const sy = toBoard ? scaleY : 1 / scaleY;
  const strokeScale = Math.sqrt(sx * sy);
  const width = el.width * strokeScale;
  if (el.type === 'shape')
    return {
      ...el,
      ...point(el),
      w: el.w * sx,
      h: el.h * sy,
      width,
      ...(el.radius !== undefined ? { radius: el.radius * Math.min(sx, sy) } : {}),
      ...(el.textSize !== undefined ? { textSize: el.textSize * sy } : {}),
    };
  return { ...el, width, pts: el.pts.map((p) => ({ ...p, ...point(p) })) };
}

export function intoPlane<T extends Element>(el: T, plane?: CoordinatePlaneEl): T {
  if (!plane || (el.type !== 'stroke' && el.type !== 'shape' && el.type !== 'poly')) return el;
  const child = { ...transformPlaneContent(el, plane, false), planeId: plane.id };
  if (child.type === 'stroke') child.baseId = null;
  if (child.type === 'shape') delete child.rot;
  return child as T;
}

export function fromPlane(el: Element, elements: readonly Element[]): Element {
  if (!isPlaneContent(el)) return el;
  const plane = planeById(elements, el.planeId);
  if (!plane) return el;
  const cached = projections.get(el);
  if (cached?.plane === plane) return cached.element;
  const element = transformPlaneContent(el, plane, true);
  projections.set(el, { plane, element });
  return element;
}

const projections = new WeakMap<Element, { plane: CoordinatePlaneEl; element: Element }>();
const orders = new WeakMap<readonly Element[], readonly Element[]>();

export function withPlaneContents(ids: ReadonlySet<string>, elements: readonly Element[]): Set<string> {
  const expanded = new Set(ids);
  for (const el of elements) if (isPlaneContent(el) && ids.has(el.planeId)) expanded.add(el.id);
  return expanded;
}

/** Подъекты следуют за своей КП, сохраняя порядок между собой. */
export function planeLayerOrder(elements: readonly Element[]): readonly Element[] {
  const cached = orders.get(elements);
  if (cached) return cached;
  if (!elements.some(isPlaneContent)) return elements;
  const contents = new Map<string, Element[]>();
  for (const el of elements) {
    if (!isPlaneContent(el)) continue;
    const children = contents.get(el.planeId) ?? [];
    children.push(el);
    contents.set(el.planeId, children);
  }
  const ordered = elements.flatMap((el) =>
    isPlaneContent(el) ? [] : [el, ...(el.type === 'coordinatePlane' ? (contents.get(el.id) ?? []) : [])],
  );
  orders.set(elements, ordered);
  return ordered;
}
