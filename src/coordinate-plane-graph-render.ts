import { localToMath, mathToLocal } from './coordinate-plane';
import { analyzeGraphExpression, type GraphExpression, type GraphFunction } from './math/graph-expression';
import { DEFAULT_PARAMETER } from './coordinate-plane-parameters';
import { movingPlaneParameters } from './coordinate-plane-playback';
import type { CoordinatePlaneEl, CoordinatePlaneGraph } from './types';

interface Point {
  x: number;
  y: number;
}
interface View {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}
interface Resource {
  result?: GraphExpression;
  promise: Promise<GraphExpression>;
}

const resources = new Map<string, Resource>();
const graphResources = new WeakMap<CoordinatePlaneGraph, Resource>();
type ParsedGraph = Extract<GraphExpression, { function: GraphFunction }>;

export async function graphParameterNames(graphs: readonly CoordinatePlaneGraph[]): Promise<string[]> {
  const results = await Promise.all(graphs.map(({ latex }) => graphExpressionResource(latex).promise));
  if (results.some((result) => 'code' in result && result.code === 'unavailable')) {
    throw new Error('Не удалось загрузить математический модуль');
  }
  return [...new Set(results.flatMap((result) => ('function' in result ? result.parameters : [])))].sort();
}

export function graphParameterValues(plane: CoordinatePlaneEl, result: ParsedGraph): Record<string, number> {
  return Object.fromEntries(
    result.parameters.map((name) => [name, plane.parameters?.[name]?.value ?? DEFAULT_PARAMETER.value]),
  );
}
export function graphExpressionResource(latex: string): Resource {
  const cached = resources.get(latex);
  if (cached) {
    resources.delete(latex);
    resources.set(latex, cached);
    return cached;
  }
  if (resources.size >= 256) resources.delete(resources.keys().next().value!);
  const resource: Resource = {
    promise: analyzeGraphExpression(latex).then((result) => {
      resource.result = result;
      if ('code' in result && result.code === 'unavailable' && resources.get(latex) === resource)
        resources.delete(latex);
      return result;
    }),
  };
  resources.set(latex, resource);
  return resource;
}

export function resourceForGraph(graph: CoordinatePlaneGraph): Resource {
  const cached = graphResources.get(graph);
  if (cached && (!cached.result || !('code' in cached.result) || cached.result.code !== 'unavailable')) return cached;
  const resource = graphExpressionResource(graph.latex);
  graphResources.set(graph, resource);
  return resource;
}

function samples(
  plane: CoordinatePlaneEl,
  fn: GraphFunction,
  zoom: number,
  view: View,
  line: (from: Point, to: Point) => void,
  moving: boolean,
): void {
  if (!(view.maxX > view.minX && zoom > 0 && Number.isFinite(zoom))) return;
  const left = localToMath(plane, { x: view.minX, y: 0 }).x;
  const right = localToMath(plane, { x: view.maxX, y: 0 }).x;
  if (!(right > left && Number.isFinite(right - left))) return;
  const columns = Math.min(moving ? 96 : 192, Math.max(12, Math.ceil(((view.maxX - view.minX) * zoom) / 7)));
  let budget = moving ? 576 : 1536;
  function point(mx: number) {
    const p = mathToLocal(plane, { x: mx, y: fn.evaluate(mx) });
    return { ...p, mx };
  }
  function visit(a: ReturnType<typeof point>, b: ReturnType<typeof point>, depth: number): void {
    if (budget <= 0) return;
    budget--;
    const mx = a.mx + (b.mx - a.mx) / 2;
    if (mx === a.mx || mx === b.mx) return;
    const m = point(mx);
    const finite = [a.y, m.y, b.y].every(Number.isFinite);
    if (!finite && ![a.y, m.y, b.y].some(Number.isFinite) && depth >= 2) return;
    const continuous = finite && fn.continuousOn(a.mx, b.mx);
    const error = Math.abs(m.y - (a.y / 2 + b.y / 2)) * zoom;
    if (continuous && (error <= (moving ? 1 : 0.65) || depth >= 8 || Math.abs(b.x - a.x) * zoom < 0.35)) {
      line(a, m);
      line(m, b);
    } else if (depth < 8) {
      visit(a, m, depth + 1);
      visit(m, b, depth + 1);
    }
  }
  let a = point(left);
  for (let i = 1; i <= columns; i++) {
    // Один сложный участок не расходует бюджет остальных видимых интервалов.
    const end = point(i === columns ? right : left + (right - left) * (i / columns));
    const remaining = budget;
    const localBudget = Math.min(remaining, 1 + Math.ceil(remaining / (columns - i + 1)) * 2);
    budget = localBudget;
    visit(a, end, 0);
    budget += remaining - localBudget;
    a = end;
  }
}

/** Полилинии в локальных координатах КП. Несмежные сегменты начинают отдельный контур. */
export function samplePlaneGraph(
  plane: CoordinatePlaneEl,
  fn: GraphFunction,
  zoom: number,
  view: View,
  moving = false,
): Point[][] {
  const paths: Point[][] = [];
  const margin = Math.max(12, 4 / zoom);
  const low = view.minY - margin;
  const high = view.maxY + margin;
  let previous: Point | undefined;

  function trim(a: Point, b: Point): Point {
    if (a.y >= low && a.y <= high) return a;
    const edge = a.y < low ? low : high;
    const scale = Math.max(1, Math.abs(a.y), Math.abs(b.y));
    const t = (edge / scale - a.y / scale) / (b.y / scale - a.y / scale);
    return { x: a.x + t * (b.x - a.x), y: edge };
  }
  samples(
    plane,
    fn,
    zoom,
    view,
    (a, b) => {
      if (Math.max(a.y, b.y) < low || Math.min(a.y, b.y) > high) return;
      // Ограничиваем конечные, но очень большие координаты до передачи в Canvas.
      const start = trim(a, b);
      const end = trim(b, a);
      if (start !== previous) paths.push([start]);
      paths.at(-1)!.push(end);
      previous = end;
    },
    moving,
  );
  return paths;
}

const paths = new WeakMap<CoordinatePlaneGraph, { key: string; path: Path2D }>();
const observed = new WeakSet<Resource>();
export function drawPlaneGraphs(
  ctx: CanvasRenderingContext2D,
  plane: CoordinatePlaneEl,
  zoom: number,
  view: View,
  onReady?: () => void,
  draft?: CoordinatePlaneGraph,
): void {
  const active = movingPlaneParameters(plane)?.names;
  const graphs = plane.graphs ?? [];
  for (const graph of draft ? [...graphs, draft] : graphs) {
    if (!graph.visible) continue;
    const resource = resourceForGraph(graph);
    if (!resource.result) {
      if (onReady && !observed.has(resource)) {
        observed.add(resource);
        void resource.promise.then((result) => {
          if (!('code' in result) || result.code !== 'unavailable') onReady();
        });
      }
      continue;
    }
    if (!('function' in resource.result)) continue;
    const { parameters } = resource.result;
    const moving = !!active && parameters.some((name) => active.has(name));
    const key = [
      plane.settings.originX,
      plane.settings.originY,
      plane.settings.scaleX,
      plane.settings.scaleY,
      zoom,
      view.minX,
      view.maxX,
      view.minY,
      view.maxY,
      moving,
      ...parameters.map((name) => plane.parameters?.[name]?.value ?? DEFAULT_PARAMETER.value),
    ].join('/');
    let cached = paths.get(graph);
    if (cached?.key !== key) {
      const path = new Path2D();
      const fn = parameters.length
        ? resource.result.bind(graphParameterValues(plane, resource.result))
        : resource.result.function;
      for (const points of samplePlaneGraph(plane, fn, zoom, view, moving)) {
        const [start, ...rest] = points;
        path.moveTo(start.x, start.y);
        for (const point of rest) path.lineTo(point.x, point.y);
      }
      cached = { key, path };
      paths.set(graph, cached);
    }
    const width = Math.max(graph.width, 0.8 / zoom);
    ctx.strokeStyle = graph.color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.setLineDash(
      graph.style === 'dashed' ? [4 * width, 2.5 * width] : graph.style === 'dotted' ? [0, 3 * width] : [],
    );
    if (graph === draft) {
      ctx.save();
      ctx.globalAlpha *= 0.45;
      ctx.stroke(cached.path);
      ctx.restore();
    } else ctx.stroke(cached.path);
  }
  ctx.setLineDash([]);
}
