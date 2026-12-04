import { localToMath, mathToLocal } from './coordinate-plane';
import { graphParameterValues, resourceForGraph } from './coordinate-plane-graph-render';
import { graphParameterIsMoving } from './coordinate-plane-parameters';
import { movingPlaneParameters } from './coordinate-plane-playback';
import {
  searchGraphPoints,
  type GraphPoint,
  type GraphPointKind,
  type GraphPointRange,
} from './math/graph-significant-points';
import type { Camera, CoordinatePlaneEl } from './types';

export const POINT_KINDS: Record<GraphPointKind, string> = {
  root: 'Нуль функции',
  yIntercept: 'Пересечение с осью Y',
  minimum: 'Локальный минимум',
  maximum: 'Локальный максимум',
  intersection: 'Пересечение графиков',
};

const numberFormat = new Intl.NumberFormat('ru', { maximumFractionDigits: 5, useGrouping: false });

function coordinate(n: number): string {
  const magnitude = Math.abs(n);
  if (magnitude > 0 && (magnitude < 0.0001 || magnitude >= 1e6))
    return n
      .toExponential(3)
      .replace(/\.?0+e/, 'e')
      .replace('.', ',')
      .replace('-', '−');
  return numberFormat.format(Object.is(n, -0) ? 0 : n).replace('-', '−');
}

export function pointCoordinates({ x, y }: GraphPoint): string {
  return '≈ (' + coordinate(x) + '; ' + coordinate(y) + ')';
}

interface Entry {
  points?: GraphPoint[];
  forExport: boolean;
  onReady?: () => void;
  ready: Promise<void>;
}
interface Job {
  iterate: Generator<void, GraphPoint[]>;
  finish: (points?: GraphPoint[]) => void;
  current: () => boolean;
}

const cache = new WeakMap<CoordinatePlaneEl, Map<string, Entry>>();
const liveRequests = new WeakMap<CanvasRenderingContext2D, Map<string, Entry>>();
const steadyPointPlanes = new WeakMap<CoordinatePlaneEl, { key: string; plane: CoordinatePlaneEl }>();
const queue: Job[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

function advance(): void {
  timer = undefined;
  const until = performance.now() + 5;
  while (queue.length && performance.now() < until) {
    const job = queue.shift()!;
    if (!job.current()) job.finish();
    else {
      const result = job.iterate.next();
      if (result.done) job.finish(result.value);
      else queue.push(job);
    }
  }
  if (queue.length) timer = setTimeout(advance, 0);
}

function mathRange(plane: CoordinatePlaneEl, view: GraphPointRange): GraphPointRange {
  const left = localToMath(plane, { x: view.minX, y: view.maxY });
  const right = localToMath(plane, { x: view.maxX, y: view.minY });
  return { minX: left.x, maxX: right.x, minY: left.y, maxY: right.y };
}

function rangeKey(view: GraphPointRange): string {
  return [view.minX, view.maxX, view.minY, view.maxY].join('/');
}

function steadyPointPlane(plane: CoordinatePlaneEl): CoordinatePlaneEl {
  const moving = movingPlaneParameters(plane);
  if (!moving) return plane;
  const keyParts: Array<string | number> = [];
  const graphs = (plane.graphs ?? []).filter((graph) => {
    if (!graph.visible) return false;
    const expression = resourceForGraph(graph).result;
    if (
      !expression ||
      !('function' in expression) ||
      expression.parameters.some((name) => graphParameterIsMoving(plane, graph.id, name, moving.names))
    )
      return false;
    keyParts.push(graph.id, ...Object.values(graphParameterValues(plane, graph.id, expression)));
    return true;
  });
  const key = JSON.stringify(keyParts);
  const previous = steadyPointPlanes.get(moving.source);
  if (previous?.key === key) return previous.plane;
  const steady = { ...plane, graphs };
  steadyPointPlanes.set(moving.source, { key, plane: steady });
  return steady;
}

function pointEntry(
  plane: CoordinatePlaneEl,
  view: GraphPointRange,
  purpose: 'read' | 'export' | CanvasRenderingContext2D,
  onReady?: () => void,
): Entry | undefined {
  const prefs = plane.significantPoints;
  let slots = typeof purpose === 'string' ? undefined : liveRequests.get(purpose);
  if (!prefs || (!prefs.intersections && !prefs.graphs) || !(view.maxX > view.minX && view.maxY > view.minY)) {
    slots?.delete(plane.id);
    return;
  }
  if (purpose !== 'export') plane = steadyPointPlane(plane);
  const key = rangeKey(view);
  const known = cache.get(plane);
  const cached = known?.get(key);
  if (cached && (cached.points || cached.forExport || purpose === 'read' || slots?.get(plane.id) === cached)) {
    if (slots?.get(plane.id) !== cached) slots?.delete(plane.id);
    if (!cached.points && onReady) cached.onReady ??= onReady;
    return cached;
  }
  if (purpose === 'read') return;
  if (purpose !== 'export') {
    slots ??= new Map();
    liveRequests.set(purpose, slots);
  }
  const graphs = (plane.graphs ?? []).filter(
    ({ id, visible }) => visible && (prefs.intersections || (prefs.graphs && Object.hasOwn(prefs.graphs, id))),
  );
  if (!graphs.length || (!prefs.graphs && graphs.length < 2)) {
    slots?.delete(plane.id);
    return;
  }
  const entries = known ?? new Map<string, Entry>();
  cache.set(plane, entries);
  // При экспорте то же окно может уже ожидать расчёта на холсте. Экспорт живёт независимо от камеры.
  const entry: Entry = {
    ready: Promise.resolve(),
    forExport: purpose === 'export',
    onReady: onReady ?? cached?.onReady,
  };
  const current = () => !slots || (slots.get(plane.id) === entry && entries.get(key) === entry);
  entries.set(key, entry);
  if (entries.size > 4) entries.delete(entries.keys().next().value!);
  slots?.set(plane.id, entry);
  entry.ready = new Promise<void>((resolve) => {
    const finish = (points?: GraphPoint[]) => {
      if (slots?.get(plane.id) === entry) slots.delete(plane.id);
      if (points) {
        entry.points = points;
        entry.onReady?.();
        entry.onReady = undefined;
      } else if (entries.get(key) === entry) entries.delete(key);
      resolve();
    };
    const start = () => {
      if (!current()) {
        finish();
        return;
      }
      const resources = graphs.map(resourceForGraph);
      void Promise.all(resources.map((resource) => resource.promise)).then(
        (results) => {
          if (!current() || results.some((result) => 'code' in result && result.code === 'unavailable')) {
            finish();
            return;
          }
          const inputs = results.flatMap((result, i) => {
            if (!('function' in result)) return [];
            const { id } = graphs[i];
            return [
              {
                id,
                fn: result.parameters.length ? result.bind(graphParameterValues(plane, id, result)) : result.function,
                options: prefs.graphs && Object.hasOwn(prefs.graphs, id) ? prefs.graphs[id] : undefined,
              },
            ];
          });
          queue.push({
            iterate: searchGraphPoints(inputs, mathRange(plane, view), !!prefs.intersections),
            current,
            finish,
          });
          timer ??= setTimeout(advance, 0);
        },
        () => finish(),
      );
    };
    if (slots) setTimeout(start, 80);
    else start();
  });
  return entry;
}

export function preparePlanePoints(plane: CoordinatePlaneEl): Promise<void> | undefined {
  return pointEntry(plane, { minX: 0, maxX: plane.w, minY: 0, maxY: plane.h }, 'export')?.ready;
}

interface Marker {
  point: GraphPoint;
  x: number;
  y: number;
}

function markers(plane: CoordinatePlaneEl, points: GraphPoint[], view: GraphPointRange): Marker[] {
  return points.flatMap((point) => {
    const { x, y } = mathToLocal(plane, point);
    const tolerance = 1e-6;
    if (
      x < view.minX - tolerance ||
      x > view.maxX + tolerance ||
      y < view.minY - tolerance ||
      y > view.maxY + tolerance
    )
      return [];
    return [{ point, x, y }];
  });
}

export function hitPlanePoint(
  plane: CoordinatePlaneEl,
  view: GraphPointRange,
  zoom: number,
  x: number,
  y: number,
  touch: boolean,
): Marker | undefined {
  const entry = pointEntry(plane, view, 'read');
  if (!entry?.points?.length) return;
  let best: Marker | undefined;
  let distance = (touch ? 14 : 9) / zoom;
  for (const marker of markers(plane, entry.points, view)) {
    const d = Math.hypot(marker.x - x, marker.y - y);
    if (d < distance) {
      distance = d;
      best = marker;
    }
  }
  return best;
}

export function planePointViewport(
  plane: CoordinatePlaneEl,
  cam: Camera,
  width: number,
  height: number,
): GraphPointRange {
  return {
    minX: Math.max(0, cam.x - plane.x),
    maxX: Math.min(plane.w, cam.x + width / cam.zoom - plane.x),
    minY: Math.max(0, cam.y - plane.y),
    maxY: Math.min(plane.h, cam.y + height / cam.zoom - plane.y),
  };
}

export function planePointPresence(plane: CoordinatePlaneEl, view: GraphPointRange): boolean | undefined {
  const points = pointEntry(plane, view, 'read')?.points;
  return points && markers(plane, points, view).length > 0;
}

export interface PointLabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlaps(a: PointLabelBox, b: PointLabelBox): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function drawPlanePoints(
  ctx: CanvasRenderingContext2D,
  plane: CoordinatePlaneEl,
  zoom: number,
  view: GraphPointRange,
  onReady?: () => void,
  axisLabels: readonly PointLabelBox[] = [],
): void {
  const points = pointEntry(plane, view, onReady ? ctx : 'read', onReady)?.points;
  if (!points?.length) return;
  const placed = markers(plane, points, view);
  const u = 1 / zoom;
  const radius = 4 * u;
  const colors = new Map(plane.graphs?.map((graph) => [graph.id, graph.color]));
  ctx.save();
  ctx.setLineDash([]);
  for (const { point, x, y } of placed) {
    const intersection = point.kinds.includes('intersection');
    ctx.beginPath();
    ctx.arc(x, y, radius + (intersection ? u : 0), 0, 2 * Math.PI);
    ctx.strokeStyle = '#273448';
    ctx.lineWidth = 4 * u;
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.8 * u;
    ctx.stroke();
    ctx.fillStyle = point.graphIds.length === 1 ? (colors.get(point.graphIds[0]) ?? '#263449') : '#263449';
    ctx.fill();
    if (intersection) {
      ctx.beginPath();
      ctx.arc(x, y, 1.65 * u, 0, 2 * Math.PI);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }
  }
  if (plane.significantPoints?.coordinates) {
    const occupied = [
      ...axisLabels,
      ...placed.map(({ x, y }) => ({ x: x - 7 * u, y: y - 7 * u, w: 14 * u, h: 14 * u })),
    ];
    ctx.font = '500 ' + 11 * u + 'px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let labels = 0;
    for (const { point, x, y } of placed) {
      if (labels >= 32) break;
      const label = pointCoordinates(point);
      const w = ctx.measureText(label).width + 8 * u;
      const h = 16 * u;
      for (const [left, top] of [
        [x + 8 * u, y - h - 4 * u],
        [x + 8 * u, y + 4 * u],
        [x - w - 8 * u, y - h - 4 * u],
        [x - w - 8 * u, y + 4 * u],
      ]) {
        const rect = { x: left, y: top, w, h };
        if (
          left < view.minX + 2 * u ||
          left + w > view.maxX - 2 * u ||
          top < view.minY + 2 * u ||
          top + h > view.maxY - 2 * u ||
          occupied.some((box) => overlaps(rect, box))
        )
          continue;
        ctx.fillStyle = '#f9fbfe';
        ctx.beginPath();
        ctx.roundRect(left, top, w, h, 4 * u);
        ctx.fill();
        ctx.fillStyle = '#243145';
        ctx.fillText(label, left + 4 * u, top + h / 2);
        occupied.push(rect);
        labels++;
        break;
      }
    }
  }
  ctx.restore();
}
