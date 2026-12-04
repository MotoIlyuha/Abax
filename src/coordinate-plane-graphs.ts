import limits from '../shared/coordinate-plane-graph-limits.json';
import { parametersForGraphs, planeParameters } from './coordinate-plane-parameters';
import type {
  CoordinatePlaneEl,
  CoordinatePlaneGraph,
  Element,
  PlaneGraphPointOptions,
  PlanePointOptions,
} from './types';

export const GRAPH_LIMITS = limits;

const PALETTE = ['#235ccc', '#b33468', '#147959', '#a65308', '#7047a8', '#087681'];

export function newPlaneGraph(id: string, index: number, latex = ''): CoordinatePlaneGraph {
  return { id, latex, color: PALETTE[index % PALETTE.length], width: 2.4, style: 'solid', visible: true };
}

export function withPlaneGraphs(plane: CoordinatePlaneEl, graphs: CoordinatePlaneGraph[]): CoordinatePlaneEl {
  const { graphs: _graphs, graphLegend, graphLegendScale, significantPoints, parameters, ...rest } = plane;
  if (!graphs.length) return rest;
  const options = significantPoints && withPointGraphIds(significantPoints, graphs);
  const graphParameters = parametersForGraphs(parameters, graphs);
  const next = {
    ...rest,
    graphs,
    ...(graphLegend && { graphLegend }),
    ...(graphLegendScale !== undefined && { graphLegendScale }),
    ...(graphParameters && { parameters: graphParameters }),
  };
  return options ? { ...next, significantPoints: options } : next;
}

export function planeGraphs(el: Element | undefined): readonly CoordinatePlaneGraph[] {
  return el?.type === 'coordinatePlane' ? (el.graphs ?? []) : [];
}

export function planeGraphState(el: Element | undefined) {
  return [
    planeGraphs(el),
    planePointOptions(el),
    planeParameters(el),
    el?.type === 'coordinatePlane' && el.graphLegend === true,
    el?.type === 'coordinatePlane' ? el.graphLegendScale : undefined,
  ];
}

export function planePointOptions(el: Element | undefined): PlanePointOptions | undefined {
  return el?.type === 'coordinatePlane' ? el.significantPoints : undefined;
}

export function withPointOptions(plane: CoordinatePlaneEl, options: PlanePointOptions): CoordinatePlaneEl {
  const { significantPoints: _options, ...rest } = plane;
  const normalized = withPointGraphIds(options, planeGraphs(plane));
  return normalized ? { ...rest, significantPoints: normalized } : rest;
}

function withPointGraphIds(
  options: PlanePointOptions,
  graphs: readonly CoordinatePlaneGraph[],
): PlanePointOptions | undefined {
  const result: PlanePointOptions = {};
  const entries = graphs.flatMap(({ id }) => {
    const flags = options.graphs && Object.hasOwn(options.graphs, id) ? options.graphs[id] : undefined;
    if (!flags) return [];
    const enabled: PlaneGraphPointOptions = {};
    if (flags.roots) enabled.roots = true;
    if (flags.yIntercept) enabled.yIntercept = true;
    if (flags.extrema) enabled.extrema = true;
    return Object.keys(enabled).length ? [[id, enabled] as const] : [];
  });
  if (entries.length) result.graphs = Object.fromEntries(entries);
  if (graphs.length && options.intersections) result.intersections = true;
  if (graphs.length && options.coordinates) result.coordinates = true;
  return Object.keys(result).length ? result : undefined;
}

function record(raw: unknown): raw is Record<string, unknown> {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw);
}

export function readPlanePointOptions(
  raw: unknown,
  graphs: readonly CoordinatePlaneGraph[],
): PlanePointOptions | undefined | null {
  if (raw === undefined) return undefined;
  if (!graphs.length || !record(raw) || !Object.keys(raw).length) return null;
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'graphs') {
      if (
        !record(value) ||
        !Object.keys(value).length ||
        Object.entries(value).some(
          ([id, flags]) =>
            !graphs.some((graph) => graph.id === id) ||
            !record(flags) ||
            !Object.keys(flags).length ||
            Object.entries(flags).some(
              ([flag, enabled]) => !['roots', 'yIntercept', 'extrema'].includes(flag) || enabled !== true,
            ),
        )
      )
        return null;
    } else if (!['intersections', 'coordinates'].includes(key) || value !== true) return null;
  }
  return withPointGraphIds(raw as PlanePointOptions, graphs);
}

export function readPlaneGraphs(raw: unknown): CoordinatePlaneGraph[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > limits.count) return null;
  const ids = new Set<string>();
  const graphs: CoordinatePlaneGraph[] = [];
  for (const value of raw) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 6) return null;
    const { id, latex, color, width, style, visible } = value;
    if (
      typeof id !== 'string' ||
      id.length > limits.idLength ||
      !/^[\w-]+$/.test(id) ||
      ids.has(id) ||
      typeof latex !== 'string' ||
      latex.length > limits.latexLength ||
      !latex.trim() ||
      typeof color !== 'string' ||
      !/^#[\da-f]{6}$/i.test(color) ||
      !Number.isFinite(width) ||
      width < limits.width[0] ||
      width > limits.width[1] ||
      !limits.styles.includes(style) ||
      typeof visible !== 'boolean'
    )
      return null;
    ids.add(id);
    graphs.push({ id, latex, color, width, style, visible });
  }
  return graphs;
}
