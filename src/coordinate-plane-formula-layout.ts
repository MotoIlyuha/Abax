import { createCoordinatePlane, fitPlaneFrame, PLANE_CLICK_SIZE, PLANE_LIMITS } from './coordinate-plane';
import { isPlaneContent } from './coordinate-plane-content';
import { elementAABB } from './geom';
import type { GraphFunction } from './math/graph-expression';
import type { Camera, CoordinatePlaneEl, Element, MathEl } from './types';

type Frame = Pick<CoordinatePlaneEl, 'x' | 'y' | 'w' | 'h'>;
type Bounds = ReturnType<typeof elementAABB>;

export function frameVisible(frame: Frame, view: Bounds): boolean {
  return frame.x >= view.x0 && frame.y >= view.y0 && frame.x + frame.w <= view.x1 && frame.y + frame.h <= view.y1;
}

export function planePlacement(
  source: MathEl,
  elements: readonly Element[],
  camera: Camera,
  width: number,
  height: number,
) {
  const { x, y, zoom } = camera;
  const view = { x0: x + 12 / zoom, y0: y + 12 / zoom, x1: x + (width - 12) / zoom, y1: y + (height - 12) / zoom };
  const bounds = elementAABB(source);
  const obstacles = elements.filter((el) => !isPlaneContent(el)).map(elementAABB);
  const w = Math.min(PLANE_CLICK_SIZE.w, width * 0.72) / zoom;
  const h = Math.min(PLANE_CLICK_SIZE.h, height * 0.68) / zoom;
  const gap = 28 / zoom;
  const centerX = (bounds.x0 + bounds.x1 - w) / 2;
  const centerY = (bounds.y0 + bounds.y1 - h) / 2;
  const fitX = Math.max(view.x0, Math.min(centerX, view.x1 - w));
  const fitY = Math.max(view.y0, Math.min(centerY, view.y1 - h));
  const free = (frame: Frame) =>
    obstacles.every(
      (b) => frame.x >= b.x1 || frame.x + frame.w <= b.x0 || frame.y >= b.y1 || frame.y + frame.h <= b.y0,
    );
  const candidates: Frame[] = [];
  function candidate(left: number, top: number) {
    candidates.push(fitPlaneFrame(left, top, left + w, top + h));
  }
  for (const offset of [0, -0.5, 0.5, -1, 1]) candidate(bounds.x1 + gap, fitY + offset * h);
  candidate(fitX, bounds.y1 + gap);
  candidate(fitX, bounds.y0 - gap - h);
  candidate(bounds.x0 - gap - w, fitY);
  for (const left of [view.x0, view.x1 - w]) {
    candidate(left, bounds.y1 + gap);
    candidate(left, bounds.y0 - gap - h);
  }
  // Если рядом занято, ищем вдоль тех же направлений за соседними объектами.
  const beside = obstacles.filter((b) => b.y0 < fitY + h && b.y1 > fitY);
  const below = obstacles.filter((b) => b.x0 < fitX + w && b.x1 > fitX);
  candidate(beside.reduce((right, b) => Math.max(right, b.x1), bounds.x1) + gap, fitY);
  candidate(fitX, below.reduce((bottom, b) => Math.max(bottom, b.y1), bounds.y1) + gap);
  candidate(beside.reduce((left, b) => Math.min(left, b.x0), bounds.x0) - gap - w, fitY);
  candidate(fitX, below.reduce((top, b) => Math.min(top, b.y0), bounds.y0) - gap - h);
  const frame = candidates.find((c) => frameVisible(c, view) && free(c)) ?? candidates.find(free);
  return frame ? { frame, view } : null;
}

function niceStep(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value));
  const ratio = value / power;
  return (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10) * power;
}

/** Начальный вид по устойчивым оценкам, чтобы выбросы у разрывов не сжимали всю кривую. */
export function planeForFunction(id: string, frame: Frame, fn: GraphFunction): CoordinatePlaneEl | null {
  const windows = [
    [-5, 5],
    [-1, 1],
    [-25, 25],
    [-125, 125],
    [-625, 625],
    [-3125, 3125],
    [-15625, 15625],
  ];
  const [minScale, maxScale] = PLANE_LIMITS.numbers.scaleX;
  const [, maxOrigin] = PLANE_LIMITS.numbers.originY;
  const scale = (pixels: number, units: number) => Math.max(minScale, Math.min(maxScale, pixels / units));
  for (const [left, right] of windows) {
    const values = Array.from({ length: 81 }, (_, i) => fn.evaluate(left + ((right - left) * i) / 80))
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    if (values.length < 2) continue;
    const low = values[Math.floor((values.length - 1) * 0.1)];
    const high = values[Math.ceil((values.length - 1) * 0.9)];
    const span = Math.max(4, high - low);
    const center = low + (high - low) / 2;
    const showHorizontalAxis = Math.abs(center) <= span * 0.65;
    const centerY = showHorizontalAxis ? 0 : center;
    const yUnits = showHorizontalAxis ? Math.max(Math.abs(low), Math.abs(high), 2) * 2.45 : span * 1.3;
    const plane = createCoordinatePlane(id, frame);
    const scaleX = scale(frame.w, right - left);
    const scaleY = scale(frame.h, yUnits);
    const originY = frame.h / 2 + centerY * scaleY;
    if (!Number.isFinite(originY) || Math.abs(originY) > maxOrigin) continue;
    if (!values.some((y) => originY - y * scaleY >= 0 && originY - y * scaleY <= frame.h)) continue;
    const step = niceStep((right - left) / 10);
    return {
      ...plane,
      settings: { ...plane.settings, originY, scaleX, scaleY, linkedScales: false, gridStep: step, labelStep: step },
    };
  }
  return null;
}
