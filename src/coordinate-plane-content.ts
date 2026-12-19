import { boardToMath, mathToBoard } from './coordinate-plane';
import { trigBoardToMath, trigCircleRadius, trigMathToBoard } from './trigonometric-circle-math';
import type { CoordinatePlaneEl, Element, PolyEl, ShapeEl, StrokeEl, TrigonometricCircleEl } from './types';

export type PlaneHostEl = CoordinatePlaneEl | TrigonometricCircleEl;
export type PlaneContent = (StrokeEl | ShapeEl | PolyEl) & { planeId: string };

export interface PlaneHostFrame {
  x: number;
  y: number;
  w: number;
  h: number;
  originX: number;
  originY: number;
  scaleX: number;
  scaleY: number;
}

export function isPlaneHost(el: Element | undefined): el is PlaneHostEl {
  return el?.type === 'coordinatePlane' || el?.type === 'trigonometricCircle';
}

export function isPlaneContent(el: Element): el is PlaneContent {
  return (el.type === 'stroke' || el.type === 'shape' || el.type === 'poly') && !!el.planeId;
}

export function planeHostFrame(host: PlaneHostEl): PlaneHostFrame {
  if (host.type === 'coordinatePlane') {
    return {
      x: host.x,
      y: host.y,
      w: host.w,
      h: host.h,
      originX: host.settings.originX,
      originY: host.settings.originY,
      scaleX: host.settings.scaleX,
      scaleY: host.settings.scaleY,
    };
  }
  const r = trigCircleRadius(host);
  return {
    x: host.x,
    y: host.y,
    w: host.w,
    h: host.h,
    originX: host.w / 2,
    originY: host.h / 2,
    scaleX: r,
    scaleY: r,
  };
}

export function planeContains(plane: PlaneHostEl, x: number, y: number): boolean {
  return x >= plane.x && y >= plane.y && x <= plane.x + plane.w && y <= plane.y + plane.h;
}

export function planeAt(
  elements: readonly Element[],
  x: number,
  y: number,
  allowed: (el: Element) => boolean,
): PlaneHostEl | undefined {
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];
    if (isPlaneHost(el) && planeContains(el, x, y) && allowed(el)) return el;
  }
}

export function planeById(elements: readonly Element[], id?: string): PlaneHostEl | undefined {
  return id ? elements.find((el): el is PlaneHostEl => isPlaneHost(el) && el.id === id) : undefined;
}

/** Геометрия хранится в математических единицах с Y вниз, чтобы сохранить контракты фигур и штрихов. */
export function transformPlaneContent<T extends StrokeEl | ShapeEl | PolyEl>(
  el: T,
  plane: PlaneHostEl,
  toBoard: boolean,
): T {
  const { scaleX, scaleY } = planeHostFrame(plane);
  const toBoardPt = (p: { x: number; y: number }) =>
    plane.type === 'coordinatePlane' ? mathToBoard(plane, p) : trigMathToBoard(plane, p);
  const toMathPt = (p: { x: number; y: number }) =>
    plane.type === 'coordinatePlane' ? boardToMath(plane, p) : trigBoardToMath(plane, p);
  const point = toBoard
    ? ({ x, y }: { x: number; y: number }) => toBoardPt({ x, y: -y || 0 })
    : (p: { x: number; y: number }) => {
        const m = toMathPt(p);
        return { x: m.x || 0, y: -m.y || 0 };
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
      ...(el.pts ? { pts: el.pts.map((p) => ({ x: p.x * sx, y: p.y * sy })) } : {}),
      ...(el.radius !== undefined ? { radius: el.radius * Math.min(sx, sy) } : {}),
      ...(el.textSize !== undefined ? { textSize: el.textSize * sy } : {}),
    };
  return { ...el, width, pts: el.pts.map((p) => ({ ...p, ...point(p) })) };
}

export function intoPlane<T extends Element>(el: T, plane?: PlaneHostEl): T {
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

const projections = new WeakMap<Element, { plane: PlaneHostEl; element: Element }>();
const orders = new WeakMap<readonly Element[], readonly Element[]>();

export function withPlaneContents(ids: ReadonlySet<string>, elements: readonly Element[]): Set<string> {
  const expanded = new Set(ids);
  for (const el of elements) if (isPlaneContent(el) && ids.has(el.planeId)) expanded.add(el.id);
  return expanded;
}

/** Подъекты следуют за своим математическим контейнером, сохраняя порядок между собой. */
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
    isPlaneContent(el) ? [] : [el, ...(isPlaneHost(el) ? (contents.get(el.id) ?? []) : [])],
  );
  orders.set(elements, ordered);
  return ordered;
}
