import type { PlaneGraphPointOptions } from '../types';
import type { GraphFunction } from './graph-expression';

export type GraphPointKind = 'root' | 'yIntercept' | 'minimum' | 'maximum' | 'intersection';

export interface GraphPoint {
  x: number;
  y: number;
  kinds: GraphPointKind[];
  graphIds: string[];
}

interface GraphInput {
  id: string;
  fn: GraphFunction;
  options?: PlaneGraphPointOptions;
}

export interface GraphPointRange {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface Sample {
  x: number;
  y: number;
}

interface Curve {
  at: (x: number) => Sample;
  continuousOn: GraphFunction['continuousOn'];
  closedBoundaryAt: GraphFunction['closedBoundaryAt'];
}

export const GRAPH_POINT_LIMIT = 96;
const COLUMNS = 384;
const REFINE_STEPS = 72;

function middle(a: number, b: number): number {
  return a + (b - a) / 2;
}

function opposite(a: number, b: number): boolean {
  return (a < 0 && b > 0) || (a > 0 && b < 0);
}

function turning(a: Sample, b: Sample, c: Sample): -1 | 0 | 1 {
  if (b.y <= a.y && b.y <= c.y && (b.y < a.y || b.y < c.y)) return 1;
  if (b.y >= a.y && b.y >= c.y && (b.y > a.y || b.y > c.y)) return -1;
  return 0;
}

function refineCrossing(curve: Curve, lo: Sample, hi: Sample): Sample | undefined {
  if (!opposite(lo.y, hi.y) || !curve.continuousOn(lo.x, hi.x)) return;
  for (let i = 0; i < REFINE_STEPS; i++) {
    const x = middle(lo.x, hi.x);
    if (x === lo.x || x === hi.x) break;
    const m = curve.at(x);
    if (!Number.isFinite(m.y)) return;
    if (m.y === 0) return m;
    if (opposite(lo.y, m.y)) hi = m;
    else lo = m;
  }
  // Наклон на финальном интервале задаёт допустимую ошибку округления x.
  const best = Math.abs(lo.y) < Math.abs(hi.y) ? lo : hi;
  const dx = hi.x - lo.x;
  const precision = 8 * Math.max(Math.abs(lo.x), Math.abs(hi.x), Number.MIN_VALUE) * Number.EPSILON;
  if (dx <= precision || dx === Number.MIN_VALUE) return best;
  // Бюджет может закончиться при приближении к нулю с очень большим исходным интервалом.
  const edge = Math.min(Math.abs(lo.y), Math.abs(hi.y));
  const other = Math.max(Math.abs(lo.y), Math.abs(hi.y));
  if (edge < other * 1e-10) return best;
  return undefined;
}

function refineTurn(curve: Curve, a: Sample, b: Sample, c: Sample, sense: -1 | 1): Sample | undefined {
  if (!curve.continuousOn(a.x, c.x)) return;
  let left = a.x;
  let right = c.x;
  let best = b;
  for (let i = 0; i < REFINE_STEPS; i++) {
    const third = (right - left) / 3;
    const x1 = left + third;
    const x2 = right - third;
    if (!(x1 > left && x2 < right && x1 < x2)) break;
    const p = curve.at(x1);
    const q = curve.at(x2);
    if (!Number.isFinite(p.y) || !Number.isFinite(q.y)) return;
    if (sense * p.y < sense * best.y) best = p;
    if (sense * q.y < sense * best.y) best = q;
    if (sense * p.y > sense * q.y) left = x1;
    else if (sense * p.y < sense * q.y) right = x2;
    else {
      left = x1;
      right = x2;
    }
  }
  const centered = curve.at(middle(left, right));
  if (sense * centered.y <= sense * best.y && best.x >= left && best.x <= right) best = centered;
  // Обе стороны должны подтверждать строгий экстремум. Монотонная полка не подходит.
  return sense * best.y < Math.min(sense * a.y, sense * c.y) ? best : undefined;
}

function touchesZero(curve: Curve, point: Sample, left: Sample, right: Sample): boolean {
  if (!Number.isFinite(point.y) || !opposite(-left.y, right.y)) return false;
  if (point.y === 0) return true;
  const step = Math.max(Math.abs(point.x) * Number.EPSILON * 8, (right.x - left.x) * 2e-12);
  const before = curve.at(point.x - step).y;
  const after = curve.at(point.x + step).y;
  const uncertainty = Math.max(Math.abs(before - point.y), Math.abs(after - point.y));
  return (
    Math.abs(point.y) <= uncertainty * 2 && Math.abs(point.y) < Math.min(Math.abs(left.y), Math.abs(right.y)) * 1e-8
  );
}

function endpoint(
  curve: Curve,
  finite: Sample,
  missing: Sample,
): { x: number; y: number; sense: -1 | 1; zero: boolean } | undefined {
  let edge = finite;
  let outside = missing;
  for (let i = 0; i < REFINE_STEPS; i++) {
    const x = middle(edge.x, outside.x);
    if (x === edge.x || x === outside.x) break;
    const probe = curve.at(x);
    if (Number.isFinite(probe.y)) edge = probe;
    else outside = probe;
  }
  const distance = finite.x - missing.x;
  // Ищем саму допустимую границу, а не предел на открытом конце области.
  const atZero = Math.min(edge.x, outside.x) <= 0 && Math.max(edge.x, outside.x) >= 0;
  if (atZero && curve.closedBoundaryAt?.(0) && Number.isFinite(curve.at(0).y)) edge = curve.at(0);
  if (!curve.closedBoundaryAt?.(edge.x)) return;
  const inside = (scale: number) => curve.at(edge.x + distance * scale);
  const a = inside(1 / 4);
  const b = inside(1 / 64);
  const c = inside(1 / 4096);
  if (![a.y, b.y, c.y].every(Number.isFinite) || !curve.continuousOn(Math.min(edge.x, a.x), Math.max(edge.x, a.x)))
    return;
  const sense = a.y > b.y && b.y > c.y && c.y >= edge.y ? 1 : a.y < b.y && b.y < c.y && c.y <= edge.y ? -1 : 0;
  if (
    !sense ||
    !(Math.abs(c.y - edge.y) < Math.abs(b.y - edge.y) / 2 && Math.abs(b.y - edge.y) < Math.abs(a.y - edge.y) / 2)
  )
    return;
  // Проба с противоположной стороны отличает границу области от одиночного отверстия.
  if (Number.isFinite(curve.at(edge.x - distance / 4096).y)) return;
  const near = inside(Math.max((Math.abs(edge.x) * Number.EPSILON * 4) / Math.abs(distance), 1e-15));
  const zero = edge.y === 0 || Math.abs(edge.y) <= Math.abs(near.y - edge.y) * 2;
  return { ...edge, sense, zero };
}

function* rootsNearGap(curve: Curve, lo: Sample, hi: Sample): Generator<Sample | undefined> {
  const intervals = [{ lo, hi, depth: 0 }];
  for (let i = 0; i < intervals.length && i < 40; i++) {
    const { lo: a, hi: b, depth } = intervals[i];
    const finite = Number.isFinite(a.y) && Number.isFinite(b.y);
    if (finite && curve.continuousOn(a.x, b.x)) {
      if (opposite(a.y, b.y)) yield refineCrossing(curve, a, b);
      if (a.y === 0 && b.y !== 0 && curve.closedBoundaryAt?.(a.x)) yield a;
      if (b.y === 0 && a.y !== 0 && curve.closedBoundaryAt?.(b.x)) yield b;
      if (a.y === 0 && b.y !== 0 && a.x > lo.x) {
        const other = curve.at(a.x - (b.x - a.x) / 8);
        if (opposite(other.y, b.y) && curve.continuousOn(other.x, b.x)) yield a;
      }
      if (b.y === 0 && a.y !== 0 && b.x < hi.x) {
        const other = curve.at(b.x + (b.x - a.x) / 8);
        if (opposite(other.y, a.y) && curve.continuousOn(a.x, other.x)) yield b;
      }
    } else if (depth < 24 && (depth < 2 || Number.isFinite(a.y) || Number.isFinite(b.y))) {
      const x = middle(a.x, b.x);
      if (x === a.x || x === b.x) continue;
      const m = curve.at(x);
      // Пробы обеих сторон разрыва получают часть бюджета.
      intervals.push({ lo: a, hi: m, depth: depth + 1 }, { lo: m, hi: b, depth: depth + 1 });
    }
    yield;
  }
}

type Hit = { point: Sample; kind: 'root' | 'minimum' | 'maximum' };

function* discover(
  curve: Curve,
  grid: Sample[],
  connected: (index: number) => boolean,
  options: { roots?: true; extrema?: true },
  budget: number,
  boundaries: boolean,
): Generator<Hit | undefined> {
  if (!options.roots && !options.extrema) return;
  const unchanged = grid.every((item) => item.y === grid[0].y);
  if (unchanged) return;
  for (let i = 1; i < grid.length - 1 && budget > 0; i++) {
    if (i % 48 === 0) yield;
    const a = grid[i - 1];
    const b = grid[i];
    const c = grid[i + 1];
    if (boundaries && curve.closedBoundaryAt && Number.isFinite(b.y)) {
      for (const neighbor of [a, c]) {
        if (Number.isFinite(neighbor.y) || budget <= 0) continue;
        budget--;
        const edge = endpoint(curve, b, neighbor);
        if (edge) {
          if (options.roots && edge.zero) yield { point: edge, kind: 'root' };
          if (options.extrema) yield { point: edge, kind: edge.sense === 1 ? 'minimum' : 'maximum' };
        }
        yield;
      }
    }
    if (options.roots && budget > 0) {
      if (!connected(i + 1) && (Number.isFinite(b.y) || Number.isFinite(c.y))) {
        budget--;
        for (const point of rootsNearGap(curve, b, c)) yield point && { point, kind: 'root' };
      } else if (opposite(b.y, c.y) && Number.isFinite(b.y) && Number.isFinite(c.y)) {
        budget--;
        const point = refineCrossing(curve, b, c);
        yield point && { point, kind: 'root' };
      }
    }
    if (!Number.isFinite(a.y) || !Number.isFinite(b.y) || !Number.isFinite(c.y) || budget <= 0) continue;
    if (options.roots && b.y === 0 && opposite(a.y, c.y) && curve.continuousOn(a.x, c.x))
      yield { point: b, kind: 'root' };
    const sense = turning(a, b, c);
    if (!sense) continue;
    if (!options.extrema && !(options.roots && opposite(-a.y, c.y))) continue;
    budget--;
    const point = refineTurn(curve, a, b, c, sense);
    if (!point) {
      yield;
      continue;
    }
    if (options.extrema) yield { point, kind: sense === 1 ? 'minimum' : 'maximum' };
    if (!options.roots) continue;
    if (touchesZero(curve, point, a, c)) {
      yield { point, kind: 'root' };
    } else {
      // Уточнённая вершина может разделять два корня внутри одного шага сетки.
      for (const [lo, hi] of [
        [a, point],
        [point, c],
      ]) {
        const root = refineCrossing(curve, lo, hi);
        if (root) yield { point: root, kind: 'root' };
      }
    }
    yield;
  }
}

/** Делит работу на небольшие части и использует общую выборку всех пар графиков. */
export function* searchGraphPoints(
  graphs: readonly GraphInput[],
  view: GraphPointRange,
  intersections: boolean,
): Generator<void, GraphPoint[]> {
  const { minX, maxX, minY, maxY } = view;
  const span = maxX - minX;
  const points: GraphPoint[] = [];
  if (!(span > 0 && Number.isFinite(span) && maxY >= minY)) return points;
  const dx = span / COLUMNS;
  const xs = Array.from({ length: COLUMNS + 3 }, (_, i) => minX + dx * (i - 1));
  if (minX <= 0 && maxX >= 0) {
    const nearest = 1 + Math.round(-minX / dx);
    if (nearest > 1 && nearest < COLUMNS + 1) xs[nearest] = 0;
    else if (!xs.includes(0)) xs.push(0);
  }
  xs.sort((a, b) => a - b);
  const gridX = xs.filter((x, i) => x !== xs[i - 1] && Number.isFinite(x));

  function add(point: Sample, kind: GraphPointKind, ids: string[]): void {
    const { x, y } = point;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const tx = Math.max(span * 2e-11, Math.abs(x) * Number.EPSILON * 16);
    const ty = Math.max((maxY - minY) * 2e-10, Math.abs(y) * Number.EPSILON * 16);
    if (x < minX - tx || x > maxX + tx || y < minY - ty || y > maxY + ty) return;
    const same = points.find((p) => Math.abs(p.x - x) <= tx && Math.abs(p.y - y) <= ty);
    if (same) {
      if (!same.kinds.includes(kind)) same.kinds.push(kind);
      for (const id of ids) if (!same.graphIds.includes(id)) same.graphIds.push(id);
    } else if (points.length < GRAPH_POINT_LIMIT) points.push({ x, y, kinds: [kind], graphIds: ids });
  }

  const grids: Sample[][] = [];
  const connectedGrid: boolean[][] = [];
  for (const { id, fn, options } of graphs) {
    if (options?.yIntercept && minX <= 0 && maxX >= 0) add({ x: 0, y: fn.evaluate(0) }, 'yIntercept', [id]);
    const samples: Sample[] = [];
    grids.push(samples);
    const connected: boolean[] = [];
    connectedGrid.push(connected);
    if (!intersections && !options?.roots && !options?.extrema) continue;
    if (!intersections && !fn.variables.length) continue;
    const curve: Curve = {
      at: (x) => ({ x, y: fn.evaluate(x) }),
      continuousOn: (a, b) => fn.continuousOn(a, b),
      closedBoundaryAt: fn.closedBoundaryAt,
    };
    for (const [i, x] of gridX.entries()) {
      const sample = curve.at(x);
      connected.push(
        i > 0 && Number.isFinite(samples[i - 1].y) && Number.isFinite(sample.y) && curve.continuousOn(gridX[i - 1], x),
      );
      samples.push(sample);
      if (i % 48 === 47) yield;
    }
    if (options && fn.variables.length) {
      for (const hit of discover(curve, samples, (index) => connected[index], options, 32, true)) {
        if (hit) add({ x: hit.point.x, y: hit.kind === 'root' ? 0 : hit.point.y }, hit.kind, [id]);
        yield;
      }
    }
  }
  if (!intersections) return points;
  for (let i = 0; i < graphs.length; i++) {
    const left = graphs[i];
    for (let j = i + 1; j < graphs.length && points.length < GRAPH_POINT_LIMIT; j++) {
      const right = graphs[j];
      if (left.fn === right.fn) continue;
      const diff = grids[i].map(({ x, y }, k) => ({ x, y: y - grids[j][k].y }));
      if (
        diff.every(
          (p, k) =>
            !Number.isFinite(p.y) ||
            Math.abs(p.y) <= 8 * Number.EPSILON * Math.max(Math.abs(grids[i][k].y), Math.abs(grids[j][k].y)),
        )
      )
        continue;
      const curve: Curve = {
        at: (x) => ({ x, y: left.fn.evaluate(x) - right.fn.evaluate(x) }),
        continuousOn: (a, b) => left.fn.continuousOn(a, b) && right.fn.continuousOn(a, b),
        closedBoundaryAt:
          left.fn.closedBoundaryAt || right.fn.closedBoundaryAt
            ? (x) => !!(left.fn.closedBoundaryAt?.(x) || right.fn.closedBoundaryAt?.(x))
            : undefined,
      };
      for (const hit of discover(
        curve,
        diff,
        (index) => connectedGrid[i][index] && connectedGrid[j][index],
        { roots: true },
        12,
        true,
      )) {
        if (hit) {
          const x = hit.point.x;
          add({ x, y: left.fn.evaluate(x) / 2 + right.fn.evaluate(x) / 2 }, 'intersection', [left.id, right.id]);
        }
        yield;
      }
      yield;
    }
  }
  return points;
}
