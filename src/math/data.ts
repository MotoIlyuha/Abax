import type { MathEl, Pt } from '../types';

export const MAX_MATH_STROKES = 256;
export const MAX_MATH_POINTS = 8_192;
export const MAX_MATH_LATEX = 4_096;
export const MAX_MATH_XML = 65_536;

export function readMathInk(value: unknown): Pt[][] | null {
  if (!Array.isArray(value) || !value.length || value.length > MAX_MATH_STROKES) return null;
  let count = 0;
  const result: Pt[][] = [];
  for (const line of value) {
    if (!Array.isArray(line) || !line.length || (count += line.length) > MAX_MATH_POINTS) return null;
    const stroke: Pt[] = [];
    for (const p of line) {
      if (
        !p ||
        !Number.isFinite(p.x) ||
        !Number.isFinite(p.y) ||
        Math.abs(p.x) > 1e5 ||
        Math.abs(p.y) > 1e5 ||
        !Number.isFinite(p.p) ||
        p.p < 0 ||
        p.p > 1
      )
        return null;
      stroke.push({ x: p.x, y: p.y, p: p.p });
    }
    result.push(stroke);
  }
  return result;
}

/** Координаты штрихов хранятся в долях рамки формулы. */
export function mathInkPoint(el: MathEl, point: Pt, toBoard: boolean): Pt {
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  const angle = (el.rot ?? 0) * (toBoard ? 1 : -1);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = toBoard ? (point.x - 0.5) * el.w : point.x - cx;
  const y = toBoard ? (point.y - 0.5) * el.h : point.y - cy;
  const dx = x * cos - y * sin;
  const dy = x * sin + y * cos;
  return { x: toBoard ? cx + dx : 0.5 + dx / el.w, y: toBoard ? cy + dy : 0.5 + dy / el.h, p: point.p };
}

export function inkBounds(strokes: readonly (readonly Pt[])[]) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const stroke of strokes) {
    for (const point of stroke) {
      x0 = Math.min(x0, point.x);
      x1 = Math.max(x1, point.x);
      y0 = Math.min(y0, point.y);
      y1 = Math.max(y1, point.y);
    }
  }
  return x0 === Infinity ? null : { x0, x1, y0, y1 };
}
