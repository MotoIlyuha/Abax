import type { Handle, HandlePos, LineCap, LineCurve, LineDash, LinePt, ShapeEl } from './types';

/** Допустимые наконечники линии (порядок совпадает с меню выбора). */
export const LINE_CAPS: readonly LineCap[] = ['none', 'arrow', 'stealth', 'sharp', 'triangle'];
/** Допустимые типы изгиба линии. */
export const LINE_CURVES: readonly LineCurve[] = ['straight', 'ortho', 'curve'];
/** Допустимые типы штриха линии. */
export const LINE_DASHES: readonly LineDash[] = ['solid', 'dashed', 'dotted'];

/** Порог совпадения точек в единицах сцены. */
const EPS = 1e-4;
/** Доля длины сегмента для ограничения касательной кривой (исключает петли). */
const CURVE_HANDLE_LIMIT = 0.45;
/** Число отрезков аппроксимации каждого кубического сегмента Безье. */
const CURVE_STEPS = 16;
/** Число отрезков аппроксимации дуги скругления в ортогональном режиме. */
const ARC_STEPS = 6;
/** Минимальная экранная длина сегмента, на котором показывается пилюля сдвига. */
export const ORTHO_PILL_MIN_SEG_PX = 20;

export function isLineCap(v: unknown): v is LineCap {
  return typeof v === 'string' && (LINE_CAPS as readonly string[]).includes(v);
}

export function isLineCurve(v: unknown): v is LineCurve {
  return typeof v === 'string' && (LINE_CURVES as readonly string[]).includes(v);
}

export function isLineDash(v: unknown): v is LineDash {
  return typeof v === 'string' && (LINE_DASHES as readonly string[]).includes(v);
}

export function sanitizeLinePts(raw: unknown): LinePt[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: LinePt[] = [];
  for (const p of raw) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return undefined;
    const rec = p as { x?: unknown; y?: unknown };
    if (typeof rec.x !== 'number' || !Number.isFinite(rec.x)) return undefined;
    if (typeof rec.y !== 'number' || !Number.isFinite(rec.y)) return undefined;
    out.push({ x: rec.x, y: rec.y });
  }
  return out;
}

/** Является ли элемент линией (включая стрелку с любыми наконечниками). */
export function isLineShape(el: { type: string; shape?: string } | null | undefined): el is ShapeEl {
  return !!el && el.type === 'shape' && el.shape === 'line';
}

export const lineCapOf = (el: ShapeEl, side: 'start' | 'end'): LineCap =>
  (side === 'start' ? el.startCap : el.endCap) ?? 'none';

export const lineCurveOf = (el: ShapeEl): LineCurve => el.lineCurve ?? 'straight';

export const lineDashOf = (el: ShapeEl): LineDash => el.lineDash ?? 'solid';

export const hasAnyLineCap = (el: ShapeEl): boolean =>
  lineCapOf(el, 'start') !== 'none' || lineCapOf(el, 'end') !== 'none';

/** Поля стиля линии без значений по умолчанию (для компактного JSON). */
export function lineStyleFields(curve?: LineCurve, dash?: LineDash): Pick<ShapeEl, 'lineCurve' | 'lineDash'> {
  return {
    ...(curve && curve !== 'straight' ? { lineCurve: curve } : {}),
    ...(dash && dash !== 'solid' ? { lineDash: dash } : {}),
  };
}

/** Все узлы линии в абсолютных координатах сцены: [начало, ...промежуточные, конец]. */
export function lineNodes(el: ShapeEl): LinePt[] {
  const out: LinePt[] = [{ x: el.x, y: el.y }];
  if (el.pts) {
    for (const p of el.pts) out.push({ x: el.x + p.x, y: el.y + p.y });
  }
  out.push({ x: el.x + el.w, y: el.y + el.h });
  return out;
}

/** Клон линии с новыми абсолютными узлами [начало, ...промежуточные, конец]. */
export function lineWithNodes(el: ShapeEl, nodes: readonly LinePt[]): ShapeEl {
  const start = nodes[0];
  const end = nodes[nodes.length - 1];
  const inner = nodes.slice(1, -1).map((p) => ({ x: p.x - start.x, y: p.y - start.y }));
  const next: ShapeEl = { ...el, x: start.x, y: start.y, w: end.x - start.x, h: end.y - start.y };
  if (inner.length > 0) next.pts = inner;
  else delete next.pts;
  return next;
}

/** Переход между координатами сцены и осями маршрута относительно начала линии. */
function rotateAround(p: LinePt, origin: LinePt, angle: number): LinePt {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const x = p.x - origin.x;
  const y = p.y - origin.y;
  return { x: origin.x + x * c - y * s, y: origin.y + x * s + y * c };
}

function localOrtho(el: ShapeEl): ShapeEl {
  const origin = { x: el.x, y: el.y };
  const local = lineWithNodes(
    el,
    lineNodes(el).map((p) => rotateAround(p, origin, -(el.orthoAngle ?? 0))),
  );
  delete local.orthoAngle;
  return local;
}

function editRotatedOrtho(el: ShapeEl, pt: LinePt, edit: (local: ShapeEl, point: LinePt) => ShapeEl): ShapeEl {
  const origin = { x: el.x, y: el.y };
  const angle = el.orthoAngle ?? 0;
  const local = edit(localOrtho(el), rotateAround(pt, origin, -angle));
  return lineWithNodes(
    el,
    lineNodes(local).map((p) => rotateAround(p, origin, angle)),
  );
}

/** Вставляет промежуточный узел после узла segIndex (в координатах сцены). */
export function insertLineNode(el: ShapeEl, segIndex: number, pt: LinePt): ShapeEl {
  const nodes = lineNodes(el);
  const at = Math.max(1, Math.min(nodes.length - 1, segIndex + 1));
  const next = nodes.slice();
  next.splice(at, 0, { x: pt.x, y: pt.y });
  return lineWithNodes(el, next);
}

/** Удаляет промежуточный узел (i — индекс в el.pts); концы не удаляются. */
export function removeLineNode(el: ShapeEl, i: number): ShapeEl | null {
  if (!el.pts || i < 0 || i >= el.pts.length) return null;
  const pts = el.pts.filter((_, k) => k !== i);
  const next: ShapeEl = { ...el };
  if (pts.length > 0) next.pts = pts;
  else delete next.pts;
  return next;
}

/** Обновляет позицию конца с сохранением абсолютных координат промежуточных узлов. */
export function moveLineEnd(el: ShapeEl, i: 0 | 1, pt: LinePt): ShapeEl {
  if (lineCurveOf(el) === 'ortho' && el.orthoAngle) {
    return editRotatedOrtho(el, pt, (local, point) => moveLineEnd(local, i, point));
  }
  if (lineCurveOf(el) === 'ortho' && el.pts?.length) return moveOrthoEnd(el, i, pt);
  if (!el.pts?.length) {
    if (i === 0) return { ...el, x: pt.x, y: pt.y, w: el.x + el.w - pt.x, h: el.y + el.h - pt.y };
    return { ...el, w: pt.x - el.x, h: pt.y - el.y };
  }
  const nodes = lineNodes(el);
  nodes[i === 0 ? 0 : nodes.length - 1] = { x: pt.x, y: pt.y };
  return lineWithNodes(el, nodes);
}

/** Перемещает промежуточный узел i (индекс в el.pts) в точку сцены pt. */
export function moveLineNode(el: ShapeEl, i: number, pt: LinePt): ShapeEl {
  if (!el.pts || i < 0 || i >= el.pts.length) return el;
  const pts = el.pts.slice();
  pts[i] = { x: pt.x - el.x, y: pt.y - el.y };
  return { ...el, pts };
}

/** Убирает совпадающие подряд вершины (с сохранением минимум 2 точек). */
function dedupPoints(pts: readonly LinePt[]): LinePt[] {
  if (pts.length <= 2) return pts.map((p) => ({ x: p.x, y: p.y }));
  const out: LinePt[] = [{ x: pts[0].x, y: pts[0].y }];
  for (let i = 1; i < pts.length; i++) {
    const prev = out[out.length - 1];
    if (Math.hypot(pts[i].x - prev.x, pts[i].y - prev.y) > EPS) out.push({ x: pts[i].x, y: pts[i].y });
  }
  if (out.length === 1) out.push({ x: pts[pts.length - 1].x, y: pts[pts.length - 1].y });
  return out;
}

/** Убирает лишние коллинеарные промежуточные вершины строго H/V полилинии. */
function simplifyOrthoPoints(raw: readonly LinePt[]): LinePt[] {
  const pts = dedupPoints(raw);
  if (pts.length <= 2) return pts;
  const out: LinePt[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const sameX = Math.abs(a.x - b.x) <= EPS && Math.abs(b.x - c.x) <= EPS;
    const sameY = Math.abs(a.y - b.y) <= EPS && Math.abs(b.y - c.y) <= EPS;
    if (!sameX && !sameY) out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Проверяет, что полилиния состоит исключительно из горизонтальных и вертикальных отрезков. */
function isAlreadyOrtho(pts: readonly LinePt[]): boolean {
  for (let i = 1; i < pts.length; i++) {
    const dx = Math.abs(pts[i].x - pts[i - 1].x);
    const dy = Math.abs(pts[i].y - pts[i - 1].y);
    if (dx > EPS && dy > EPS) return false;
  }
  return true;
}

/** Ортогональный маршрут через заданные узлы (все отрезки строго горизонтальны или вертикальны). */
export function orthoPoints(el: ShapeEl): LinePt[] {
  if (el.orthoAngle) {
    const origin = { x: el.x, y: el.y };
    return orthoPoints(localOrtho(el)).map((p) => rotateAround(p, origin, el.orthoAngle!));
  }
  const nodes = lineNodes(el);
  if (nodes.length === 2) {
    const [a, b] = nodes;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.abs(dx) <= 1 || Math.abs(dy) <= 1) return [a, b];
    if (Math.abs(dx) >= Math.abs(dy)) {
      const mx = a.x + dx / 2;
      return [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b];
    }
    const my = a.y + dy / 2;
    return [a, { x: a.x, y: my }, { x: b.x, y: my }, b];
  }
  if (isAlreadyOrtho(nodes)) return simplifyOrthoPoints(nodes);
  const out: LinePt[] = [nodes[0]];
  for (let i = 1; i < nodes.length; i++) {
    const prev = out[out.length - 1];
    const next = nodes[i];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    if (Math.abs(dx) > EPS && Math.abs(dy) > EPS) {
      if (Math.abs(dx) >= Math.abs(dy)) out.push({ x: next.x, y: prev.y });
      else out.push({ x: prev.x, y: next.y });
    }
    out.push(next);
  }
  return simplifyOrthoPoints(out);
}

export interface OrthoSegment {
  /** Индекс сегмента (от pts[i] до pts[i + 1]). */
  i: number;
  a: LinePt;
  b: LinePt;
  /** Ось перемещения пилюли: 'y' для горизонтального сегмента, 'x' для вертикального. */
  axis: 'x' | 'y';
  mid: LinePt;
  len: number;
}

/** Список сегментов ортогональной полилинии. */
export function orthoSegments(pts: readonly LinePt[]): OrthoSegment[] {
  const out: OrthoSegment[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    const len = Math.hypot(dx, dy);
    if (len <= EPS) continue;
    const axis: 'x' | 'y' = dx >= dy ? 'y' : 'x';
    out.push({ i, a, b, axis, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, len });
  }
  return out;
}

/** Сдвиг конца ортогональной линии с сохранением перпендикулярности соседнего участка. */
function moveOrthoEnd(el: ShapeEl, endIdx: 0 | 1, pt: LinePt): ShapeEl {
  const pts = orthoPoints(el);
  if (pts.length <= 2) {
    const next = pts.slice();
    next[endIdx] = { x: pt.x, y: pt.y };
    const [a, b] = next;
    const base = { ...el, x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
    delete base.pts;
    return base;
  }
  const next = pts.map((p) => ({ x: p.x, y: p.y }));
  if (endIdx === 0) {
    const horizontal = Math.abs(next[1].x - next[0].x) >= Math.abs(next[1].y - next[0].y);
    next[0] = { x: pt.x, y: pt.y };
    if (horizontal) next[1].y = pt.y;
    else next[1].x = pt.x;
  } else {
    const last = next.length - 1;
    const horizontal = Math.abs(next[last].x - next[last - 1].x) >= Math.abs(next[last].y - next[last - 1].y);
    next[last] = { x: pt.x, y: pt.y };
    if (horizontal) next[last - 1].y = pt.y;
    else next[last - 1].x = pt.x;
  }
  return lineWithNodes(el, simplifyOrthoPoints(next));
}

/**
 * Сдвигает ортогональный сегмент segIndex перпендикулярно его оси.
 * Если тянут крайний сегмент, у неподвижного конца добавляется перпендикулярный перелом.
 */
export function moveOrthoSegment(el: ShapeEl, segIndex: number, pt: LinePt): ShapeEl {
  if (el.orthoAngle) {
    return editRotatedOrtho(el, pt, (local, point) => moveOrthoSegment(local, segIndex, point));
  }
  const pts = orthoPoints(el).map((p) => ({ x: p.x, y: p.y }));
  if (segIndex < 0 || segIndex >= pts.length - 1) return el;
  const a = pts[segIndex];
  const b = pts[segIndex + 1];
  const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  const lastSeg = pts.length - 2;
  const value = horizontal ? pt.y : pt.x;

  if (segIndex > 0 && segIndex < lastSeg) {
    if (horizontal) {
      a.y = value;
      b.y = value;
    } else {
      a.x = value;
      b.x = value;
    }
    return lineWithNodes(el, dedupPoints(pts));
  }

  // Крайний сегмент: концы остаются закреплёнными, вставляем перелом рядом с концом.
  const out: LinePt[] = [];
  if (segIndex === 0 && segIndex === lastSeg) {
    if (horizontal) {
      out.push({ x: a.x, y: a.y }, { x: a.x, y: value }, { x: b.x, y: value }, { x: b.x, y: b.y });
    } else {
      out.push({ x: a.x, y: a.y }, { x: value, y: a.y }, { x: value, y: b.y }, { x: b.x, y: b.y });
    }
    return lineWithNodes(el, dedupPoints(out));
  }
  if (segIndex === 0) {
    if (horizontal) {
      out.push({ x: a.x, y: a.y }, { x: a.x, y: value }, { x: b.x, y: value }, ...pts.slice(2));
    } else {
      out.push({ x: a.x, y: a.y }, { x: value, y: a.y }, { x: value, y: b.y }, ...pts.slice(2));
    }
    return lineWithNodes(el, dedupPoints(out));
  }
  // segIndex === lastSeg
  const head = pts.slice(0, segIndex);
  if (horizontal) {
    out.push(...head, { x: a.x, y: value }, { x: b.x, y: value }, { x: b.x, y: b.y });
  } else {
    out.push(...head, { x: value, y: a.y }, { x: value, y: b.y }, { x: b.x, y: b.y });
  }
  return lineWithNodes(el, dedupPoints(out));
}

export interface CubicSeg {
  p0: LinePt;
  c1: LinePt;
  c2: LinePt;
  p3: LinePt;
}

/**
 * Кубические сегменты Безье для плавной кривой (Catmull-Rom с ограничением касательных,
 * чтобы на неравных сегментах не образовывались петли). Для 2 узлов возвращает прямую.
 */
export function curveCubicSegments(nodes: readonly LinePt[]): CubicSeg[] {
  const n = nodes.length;
  if (n < 2) return [];
  if (n === 2) {
    const [p0, p3] = nodes;
    return [
      {
        p0,
        c1: { x: p0.x + (p3.x - p0.x) / 3, y: p0.y + (p3.y - p0.y) / 3 },
        c2: { x: p0.x + ((p3.x - p0.x) * 2) / 3, y: p0.y + ((p3.y - p0.y) * 2) / 3 },
        p3,
      },
    ];
  }
  const clampVec = (dx: number, dy: number, maxLen: number): LinePt => {
    const len = Math.hypot(dx, dy);
    if (len <= maxLen || len < EPS) return { x: dx, y: dy };
    const k = maxLen / len;
    return { x: dx * k, y: dy * k };
  };
  const out: CubicSeg[] = [];
  for (let i = 0; i < n - 1; i++) {
    const p0 = nodes[i];
    const p3 = nodes[i + 1];
    const prev = i > 0 ? nodes[i - 1] : p0;
    const next = i + 2 < n ? nodes[i + 2] : p3;
    const segLen = Math.hypot(p3.x - p0.x, p3.y - p0.y);
    const maxLen = segLen * CURVE_HANDLE_LIMIT;
    const v1 = clampVec((p3.x - prev.x) / 6, (p3.y - prev.y) / 6, maxLen);
    const v2 = clampVec((next.x - p0.x) / 6, (next.y - p0.y) / 6, maxLen);
    out.push({
      p0,
      c1: { x: p0.x + v1.x, y: p0.y + v1.y },
      c2: { x: p3.x - v2.x, y: p3.y - v2.y },
      p3,
    });
  }
  return out;
}

export function evalCubic(seg: CubicSeg, t: number): LinePt {
  const u = 1 - t;
  const u2 = u * u;
  const t2 = t * t;
  return {
    x: u2 * u * seg.p0.x + 3 * u2 * t * seg.c1.x + 3 * u * t2 * seg.c2.x + t2 * t * seg.p3.x,
    y: u2 * u * seg.p0.y + 3 * u2 * t * seg.c1.y + 3 * u * t2 * seg.c2.y + t2 * t * seg.p3.y,
  };
}

/** Базовый радиус скругления углов ортогональной линии. */
export function orthoCornerRadius(width: number): number {
  return Math.min(Math.max(width * 2.5, 10), 16);
}

export interface OrthoCorner {
  inPt: LinePt;
  vertex: LinePt;
  outPt: LinePt;
  radius: number;
}

/** Геометрия каждого внутреннего скруглённого угла ортогональной линии. */
export function orthoCornerGeometry(pts: readonly LinePt[], width: number): (OrthoCorner | null)[] {
  const baseR = orthoCornerRadius(width);
  const corners: (OrthoCorner | null)[] = new Array(pts.length).fill(null);
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const l1 = Math.hypot(b.x - a.x, b.y - a.y);
    const l2 = Math.hypot(c.x - b.x, c.y - b.y);
    if (l1 <= EPS || l2 <= EPS) continue;
    const d1x = (b.x - a.x) / l1;
    const d1y = (b.y - a.y) / l1;
    const d2x = (c.x - b.x) / l2;
    const d2y = (c.y - b.y) / l2;
    if (Math.abs(d1x * d2y - d1y * d2x) < 1e-3) continue;
    const r = Math.min(baseR, l1 / 2, l2 / 2);
    if (r < 0.5) continue;
    corners[i] = {
      inPt: { x: b.x - d1x * r, y: b.y - d1y * r },
      vertex: b,
      outPt: { x: b.x + d2x * r, y: b.y + d2y * r },
      radius: r,
    };
  }
  return corners;
}

/** Сэмплированная полилиния для точного рендера укороченного пути, AABB и hitTest. */
export function lineSampledPath(el: ShapeEl): LinePt[] {
  const curve = lineCurveOf(el);
  if (curve === 'straight') return lineNodes(el);
  if (curve === 'curve') {
    const segs = curveCubicSegments(lineNodes(el));
    if (segs.length === 0) return lineNodes(el);
    const out: LinePt[] = [segs[0].p0];
    for (const seg of segs) {
      for (let k = 1; k <= CURVE_STEPS; k++) out.push(evalCubic(seg, k / CURVE_STEPS));
    }
    return out;
  }
  // ortho со скруглёнными углами (квадратичная аппроксимация угла повторяет arcTo с высокой точностью)
  const pts = orthoPoints(el);
  const corners = orthoCornerGeometry(pts, el.width);
  const out: LinePt[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const corner = corners[i];
    if (!corner) {
      out.push(pts[i]);
      continue;
    }
    out.push(corner.inPt);
    const p0 = corner.inPt;
    const p1 = corner.vertex;
    const p2 = corner.outPt;
    for (let k = 1; k <= ARC_STEPS; k++) {
      const t = k / ARC_STEPS;
      const u = 1 - t;
      out.push({
        x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
        y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
      });
    }
  }
  if (pts.length > 1) out.push(pts[pts.length - 1]);
  return dedupPoints(out);
}

/** Полная длина полилинии. */
export function polylineLength(pts: readonly LinePt[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return total;
}

/** Укорачивает начало и конец полилинии на заданные длины вдоль пути. */
export function trimLinePolyline(pts: readonly LinePt[], trimStart: number, trimEnd: number): LinePt[] {
  if (pts.length < 2 || (trimStart <= 0 && trimEnd <= 0)) return pts.slice();
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  const total = cum[cum.length - 1];
  if (total <= EPS) return pts.slice();
  const from = Math.max(0, trimStart);
  const to = Math.max(from, total - Math.max(0, trimEnd));
  if (to - from <= EPS) return [];

  const sampleAt = (dist: number): LinePt => {
    for (let i = 1; i < cum.length; i++) {
      if (dist <= cum[i] || i === cum.length - 1) {
        const segLen = cum[i] - cum[i - 1];
        const t = segLen > EPS ? (dist - cum[i - 1]) / segLen : 0;
        return {
          x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t,
          y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t,
        };
      }
    }
    return pts[pts.length - 1];
  };

  const out: LinePt[] = [sampleAt(from)];
  for (let i = 1; i < pts.length - 1; i++) {
    if (cum[i] > from + EPS && cum[i] < to - EPS) out.push(pts[i]);
  }
  out.push(sampleAt(to));
  return out;
}

/** Направление наружу (к острию) для начала и конца линии. */
export function lineEndAngles(el: ShapeEl): { start: number; end: number } {
  const curve = lineCurveOf(el);
  const angle = (dx: number, dy: number, fallback: number) =>
    Math.hypot(dx, dy) > EPS ? Math.atan2(dy, dx) : fallback;
  if (curve === 'curve') {
    const segs = curveCubicSegments(lineNodes(el));
    if (segs.length > 0) {
      const first = segs[0];
      const last = segs[segs.length - 1];
      const fallbackStart = angle(first.p0.x - first.p3.x, first.p0.y - first.p3.y, Math.PI);
      const fallbackEnd = angle(last.p3.x - last.p0.x, last.p3.y - last.p0.y, 0);
      return {
        start: angle(first.p0.x - first.c1.x, first.p0.y - first.c1.y, fallbackStart),
        end: angle(last.p3.x - last.c2.x, last.p3.y - last.c2.y, fallbackEnd),
      };
    }
  }
  const pts = curve === 'ortho' ? orthoPoints(el) : lineNodes(el);
  if (pts.length < 2) return { start: Math.PI, end: 0 };
  const a = pts[0];
  const b = pts[1];
  const c = pts[pts.length - 2];
  const d = pts[pts.length - 1];
  return {
    start: angle(a.x - b.x, a.y - b.y, Math.PI),
    end: angle(d.x - c.x, d.y - c.y, 0),
  };
}

export interface CapGeometry {
  cap: LineCap;
  kind: 'none' | 'open' | 'filled';
  /** Точки усов (для open) или вершины замкнутого контура (для filled). */
  points: LinePt[];
  /** Длина укорачивания древка от острия, чтобы не торчало сквозь наконечник. */
  trim: number;
  /** Масштабированная длина наконечника. */
  length: number;
}

function capLength(cap: LineCap, width: number): number {
  switch (cap) {
    case 'arrow':
      return Math.min(Math.max(width * 4.5, 12), 46);
    case 'stealth':
      return Math.min(Math.max(width * 4.5, 14), 48);
    case 'sharp':
      return Math.min(Math.max(width * 4.8, 16), 52);
    case 'triangle':
      return Math.min(Math.max(width * 4.2, 14), 46);
    default:
      return 0;
  }
}

/** Строит геометрию наконечника в точке tip с направлением angle наружу. */
export function capGeometry(tip: LinePt, angle: number, cap: LineCap, width: number, scale = 1): CapGeometry {
  if (cap === 'none') return { cap, kind: 'none', points: [], trim: 0, length: 0 };
  const hl = capLength(cap, width) * scale;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // Локальные координаты (back — назад от острия, side — поперёк).
  const pt = (back: number, side: number): LinePt => ({
    x: tip.x - back * cos - side * sin,
    y: tip.y - back * sin + side * cos,
  });
  if (cap === 'arrow') {
    const s = 0.45;
    const dx = hl * Math.cos(s);
    const dy = hl * Math.sin(s);
    return {
      cap,
      kind: 'open',
      points: [pt(dx, dy), { x: tip.x, y: tip.y }, pt(dx, -dy)],
      trim: 0,
      length: hl,
    };
  }
  if (cap === 'stealth') {
    const hw = hl * 0.45;
    const notch = hl * 0.28;
    return {
      cap,
      kind: 'filled',
      points: [{ x: tip.x, y: tip.y }, pt(hl, hw), pt(hl - notch, 0), pt(hl, -hw)],
      trim: Math.max(0, hl - notch - width * 0.35),
      length: hl,
    };
  }
  if (cap === 'sharp') {
    const hw = hl * 0.27;
    const notch = hl * 0.14;
    return {
      cap,
      kind: 'filled',
      points: [{ x: tip.x, y: tip.y }, pt(hl, hw), pt(hl - notch, 0), pt(hl, -hw)],
      trim: Math.max(0, hl - notch - width * 0.35),
      length: hl,
    };
  }
  // triangle
  const hw = hl * 0.44;
  return {
    cap,
    kind: 'filled',
    points: [{ x: tip.x, y: tip.y }, pt(hl, hw), pt(hl, -hw)],
    trim: Math.max(0, hl - width * 0.35),
    length: hl,
  };
}

/** Возвращает геометрию обоих наконечников с уменьшением размера на очень короткой линии. */
export function lineCapsGeometry(el: ShapeEl): { start: CapGeometry; end: CapGeometry } {
  const startCap = lineCapOf(el, 'start');
  const endCap = lineCapOf(el, 'end');
  const nodes = lineNodes(el);
  const startPt = nodes[0];
  const endPt = nodes[nodes.length - 1];
  const angles = lineEndAngles(el);
  const total = polylineLength(lineSampledPath(el));
  const rawStart = capLength(startCap, el.width);
  const rawEnd = capLength(endCap, el.width);
  const need = (startCap === 'none' ? 0 : rawStart * 0.6) + (endCap === 'none' ? 0 : rawEnd * 0.6);
  const scale = total > EPS && need > total ? Math.max(0.35, total / need) : 1;
  return {
    start: capGeometry(startPt, angles.start, startCap, el.width, scale),
    end: capGeometry(endPt, angles.end, endCap, el.width, scale),
  };
}

/** Паттерн штриха для ctx.setLineDash. */
export function lineDashPattern(dash: LineDash, width: number): number[] {
  if (dash === 'dashed') return [Math.max(width * 3.2, 8), Math.max(width * 2.2, 6)];
  if (dash === 'dotted') return [0.01, Math.max(width * 2.2, 5)];
  return [];
}

/** Расстояние от точки до отрезка. */
function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointInPoly(x: number, y: number, pts: readonly LinePt[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Габаритный прямоугольник линии с учётом всех сегментов, кривизны, толщины и наконечников. */
export function lineAABB(el: ShapeEl): { x0: number; y0: number; x1: number; y1: number } {
  const sampled = lineSampledPath(el);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of sampled) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  const caps = lineCapsGeometry(el);
  const pad = el.width / 2;
  for (const cap of [caps.start, caps.end]) {
    for (const p of cap.points) {
      if (p.x - pad < x0) x0 = p.x - pad;
      if (p.x + pad > x1) x1 = p.x + pad;
      if (p.y - pad < y0) y0 = p.y - pad;
      if (p.y + pad > y1) y1 = p.y + pad;
    }
  }
  if (!Number.isFinite(x0)) {
    return {
      x0: Math.min(el.x, el.x + el.w),
      y0: Math.min(el.y, el.y + el.h),
      x1: Math.max(el.x, el.x + el.w),
      y1: Math.max(el.y, el.y + el.h),
    };
  }
  // Для простой линии без наконечников сохраняем точные координаты концов без лишнего запаса.
  if (caps.start.kind === 'none' && caps.end.kind === 'none' && !el.pts?.length && lineCurveOf(el) === 'straight') {
    return {
      x0: Math.min(el.x, el.x + el.w),
      y0: Math.min(el.y, el.y + el.h),
      x1: Math.max(el.x, el.x + el.w),
      y1: Math.max(el.y, el.y + el.h),
    };
  }
  return { x0, y0, x1, y1 };
}

/** Попадание точки (x, y) в линию, включая кривую, ортогональные участки и наконечники. */
export function lineHitTest(el: ShapeEl, x: number, y: number, tol: number): boolean {
  const reach = tol + el.width;
  const sampled = lineSampledPath(el);
  if (sampled.length === 1) return Math.hypot(x - sampled[0].x, y - sampled[0].y) <= reach;
  for (let i = 1; i < sampled.length; i++) {
    if (distToSeg(x, y, sampled[i - 1].x, sampled[i - 1].y, sampled[i].x, sampled[i].y) <= reach) return true;
  }
  const caps = lineCapsGeometry(el);
  for (const cap of [caps.start, caps.end]) {
    if (cap.kind === 'none') continue;
    if (cap.kind === 'filled' && pointInPoly(x, y, cap.points)) return true;
    const n = cap.points.length;
    const last = cap.kind === 'filled' ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const a = cap.points[i];
      const b = cap.points[(i + 1) % n];
      if (distToSeg(x, y, a.x, a.y, b.x, b.y) <= reach) return true;
    }
  }
  return false;
}

/**
 * Экранные размеры пилюли сдвига ортогонального сегмента.
 * Если длина сегмента на экране слишком мала, возвращает null.
 */
export function orthoPillLengthPx(segLenScene: number, zoom: number): number | null {
  const px = segLenScene * zoom;
  if (px < ORTHO_PILL_MIN_SEG_PX) return null;
  return Math.min(20, Math.max(10, px - 14));
}

/** Ручки редактирования линии: концы, промежуточные узлы и точки вставки (или пилюли в ortho). */
export function lineHandles(el: ShapeEl, zoom: number): HandlePos[] {
  const nodes = lineNodes(el);
  const out: HandlePos[] = [{ h: { kind: 'end', i: 0 }, x: nodes[0].x, y: nodes[0].y }];
  const curve = lineCurveOf(el);
  if (curve === 'ortho') {
    out.push({ h: { kind: 'end', i: 1 }, x: nodes[nodes.length - 1].x, y: nodes[nodes.length - 1].y });
    const angle = el.orthoAngle ?? 0;
    const origin = { x: el.x, y: el.y };
    const pts = orthoPoints(angle ? localOrtho(el) : el);
    for (const seg of orthoSegments(pts)) {
      const lenPx = orthoPillLengthPx(seg.len, zoom);
      if (lenPx === null) continue;
      const mid = angle ? rotateAround(seg.mid, origin, angle) : seg.mid;
      out.push({
        h: { kind: 'segment', i: seg.i, axis: seg.axis },
        x: mid.x,
        y: mid.y,
        axis: seg.axis,
        len: lenPx,
        angle,
      });
    }
    return out;
  }
  for (let i = 1; i < nodes.length - 1; i++) {
    out.push({ h: { kind: 'node', i: i - 1 }, x: nodes[i].x, y: nodes[i].y });
  }
  out.push({ h: { kind: 'end', i: 1 }, x: nodes[nodes.length - 1].x, y: nodes[nodes.length - 1].y });
  if (curve === 'curve') {
    const segs = curveCubicSegments(nodes);
    for (let i = 0; i < segs.length; i++) {
      const mid = evalCubic(segs[i], 0.5);
      out.push({ h: { kind: 'insert', i }, x: mid.x, y: mid.y });
    }
  } else {
    for (let i = 0; i < nodes.length - 1; i++) {
      out.push({
        h: { kind: 'insert', i },
        x: (nodes[i].x + nodes[i + 1].x) / 2,
        y: (nodes[i].y + nodes[i + 1].y) / 2,
      });
    }
  }
  return out;
}

/** Проверка попадания курсора (x, y) в ручку линии (для пилюли учитывается её длина). */
export function hitLineHandle(hp: HandlePos, x: number, y: number, zoom: number, hitPx: number): boolean {
  const r = hitPx / zoom;
  if (hp.h.kind === 'segment') {
    const half = (hp.len ?? 16) / 2 / zoom;
    const angle = (hp.angle ?? 0) + (hp.axis === 'y' ? 0 : Math.PI / 2);
    const dx = Math.cos(angle) * half;
    const dy = Math.sin(angle) * half;
    return distToSeg(x, y, hp.x - dx, hp.y - dy, hp.x + dx, hp.y + dy) <= r;
  }
  return Math.hypot(hp.x - x, hp.y - y) <= r;
}

/** Применяет перетаскивание ручки к линии. */
export function applyLineHandle(el: ShapeEl, h: Handle, pt: LinePt): ShapeEl {
  if (h.kind === 'end') return moveLineEnd(el, h.i, pt);
  if (h.kind === 'node') return moveLineNode(el, h.i, pt);
  if (h.kind === 'segment') return moveOrthoSegment(el, h.i, pt);
  return el;
}
