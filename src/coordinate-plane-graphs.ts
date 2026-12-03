import limits from '../shared/coordinate-plane-graph-limits.json';
import type { CoordinatePlaneEl, CoordinatePlaneGraph, Element } from './types';

export const GRAPH_LIMITS = limits;

const PALETTE = ['#235ccc', '#b33468', '#147959', '#a65308', '#7047a8', '#087681'];

export function newPlaneGraph(id: string, index: number, latex = ''): CoordinatePlaneGraph {
  return { id, latex, color: PALETTE[index % PALETTE.length], width: 2.4, style: 'solid', visible: true };
}

export function withPlaneGraphs(plane: CoordinatePlaneEl, graphs: CoordinatePlaneGraph[]): CoordinatePlaneEl {
  if (graphs.length) return { ...plane, graphs };
  const { graphs: _graphs, ...rest } = plane;
  return rest;
}

export function planeGraphs(el: Element | undefined): readonly CoordinatePlaneGraph[] {
  return el?.type === 'coordinatePlane' ? (el.graphs ?? []) : [];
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
