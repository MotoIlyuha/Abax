import limits from '../shared/coordinate-plane-parameter-limits.json';
import graphLimits from '../shared/coordinate-plane-graph-limits.json';
import type { CoordinatePlaneEl, CoordinatePlaneGraph, Element, PlaneParameter } from './types';

export const PARAMETER_LIMITS = limits;
export const PARAMETER_SYMBOL = new RegExp(limits.symbol);
export const DEFAULT_PARAMETER: Readonly<PlaneParameter> = {
  value: 1,
  min: -5,
  max: 5,
  step: 0.1,
  duration: 6,
  mode: 'alternate',
};

function record(raw: unknown): raw is Record<string, unknown> {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw);
}

function within(value: unknown, [min, max]: number[]): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export function readPlaneParameters(
  raw: unknown,
  graphs: readonly CoordinatePlaneGraph[] = [],
): Record<string, PlaneParameter> | null {
  if (!record(raw)) return null;
  const entries = Object.entries(raw);
  if (!entries.length || entries.length > limits.count * (graphs.length + 1)) return null;
  const parameters: Record<string, PlaneParameter> = {};
  const counts = new Map<string, number>();
  const graphIds = new Set(graphs.map(({ id }) => id));
  for (const [key, data] of entries) {
    const [scope, name] = splitParameterKey(key);
    if (scope && !graphIds.has(scope)) return null;
    const count = (counts.get(scope) ?? 0) + 1;
    if (
      count > limits.count ||
      !PARAMETER_SYMBOL.test(name) ||
      !record(data) ||
      Object.keys(data).length !== (Object.hasOwn(data, 'speed') ? 7 : 6)
    )
      return null;
    counts.set(scope, count);
    const { value, min, max, step, duration, mode, speed } = data;
    if (
      !within(min, limits.value) ||
      !within(max, limits.value) ||
      max <= min ||
      !within(value, [min, max]) ||
      !within(step, limits.step) ||
      step > max - min ||
      !within(duration, limits.duration) ||
      (Object.hasOwn(data, 'speed') && (typeof speed !== 'number' || !limits.speeds.includes(speed))) ||
      (mode !== 'once' && mode !== 'loop' && mode !== 'alternate')
    )
      return null;
    parameters[key] = { value, min, max, step, duration, mode, ...(typeof speed === 'number' && { speed }) };
  }
  return parameters;
}

export function planeParameters(el: Element | undefined): CoordinatePlaneEl['parameters'] {
  return el?.type === 'coordinatePlane' ? el.parameters : undefined;
}

// Двоеточие допустимо только как разделитель между id графика и именем переменной.
export function graphParameterKey(graphId: string, name: string): string {
  return graphId + ':' + name;
}

function splitParameterKey(key: string): [scope: string, name: string] {
  const separator = key.indexOf(':');
  return separator <= 0 ? ['', key] : [key.slice(0, separator), key.slice(separator + 1)];
}

export function storedParameter(plane: CoordinatePlaneEl, key: string): PlaneParameter | undefined {
  const parameters = plane.parameters;
  if (!parameters) return;
  if (Object.hasOwn(parameters, key)) return parameters[key];
  const [scope, name] = splitParameterKey(key);
  // Общие переменные из старых досок становятся начальными значениями каждого графика.
  if (scope && plane.graphs?.some(({ id }) => id === scope) && Object.hasOwn(parameters, name)) return parameters[name];
}

export function withGraphParameters(
  plane: CoordinatePlaneEl,
  graphId: string,
  names: readonly string[],
  previousNames: readonly string[] = [],
): CoordinatePlaneEl {
  const { parameters, ...rest } = plane;
  const entries = Object.entries(parameters ?? {}).filter(([key]) => splitParameterKey(key)[0] !== graphId);
  for (const name of names) {
    const key = graphParameterKey(graphId, name);
    const previous = parameters?.[key] ?? (previousNames.includes(name) ? parameters?.[name] : undefined);
    entries.push([key, previous ?? { ...DEFAULT_PARAMETER }]);
  }
  return entries.length ? { ...rest, parameters: Object.fromEntries(entries) } : rest;
}

export function graphParameterIsMoving(
  plane: CoordinatePlaneEl,
  graphId: string,
  name: string,
  moving: ReadonlySet<string>,
): boolean {
  const key = graphParameterKey(graphId, name);
  return moving.has(key) || (moving.has(name) && !Object.hasOwn(plane.parameters ?? {}, key));
}

export function parametersForGraphs(
  parameters: CoordinatePlaneEl['parameters'],
  graphs: readonly CoordinatePlaneGraph[],
): CoordinatePlaneEl['parameters'] {
  if (!parameters || !Object.keys(parameters).some((key) => key.includes(':'))) return parameters;
  const ids = new Set(graphs.map(({ id }) => id));
  const entries = Object.entries(parameters).filter(([key]) => {
    const [scope] = splitParameterKey(key);
    return !scope || ids.has(scope);
  });
  if (entries.length === Object.keys(parameters).length) return parameters;
  return entries.length ? Object.fromEntries(entries) : undefined;
}

export interface ParameterTrack {
  parameter: PlaneParameter;
  phase: number;
  motion: 'playing' | 'paused' | 'held';
}

export type ParameterTracks = Record<string, ParameterTrack>;

export function trackPhase(track: ParameterTrack, elapsedMs: number): number {
  const phase =
    track.phase +
    (track.motion === 'playing'
      ? (Math.max(0, elapsedMs) * (track.parameter.speed ?? 1)) / 1000 / track.parameter.duration
      : 0);
  if (track.parameter.mode === 'once') return Math.min(1, phase);
  return phase % (track.parameter.mode === 'alternate' ? 2 : 1);
}

export function trackValue(track: ParameterTrack, elapsedMs: number): number {
  if (track.motion === 'held') return track.parameter.value;
  const phase = trackPhase(track, elapsedMs);
  const { min, max } = track.parameter;
  return Math.min(max, min + (phase <= 1 ? phase : 2 - phase) * (max - min));
}

export function advanceParameterTracks(tracks: ParameterTracks, elapsedMs: number): ParameterTracks {
  return Object.fromEntries(
    Object.entries(tracks).map(([name, track]) => [
      name,
      {
        ...track,
        phase: trackPhase(track, elapsedMs),
        parameter: { ...track.parameter, value: trackValue(track, elapsedMs) },
      },
    ]),
  );
}

export function readParameterTracks(raw: unknown, plane: CoordinatePlaneEl): ParameterTracks | null {
  if (!record(raw) || !plane.parameters) return null;
  const entries = Object.entries(raw);
  if (!entries.length || entries.length > limits.count * (graphLimits.count + 1)) return null;
  const tracks: ParameterTracks = {};
  const parameters = { ...plane.parameters };
  for (const [name, entry] of entries) {
    if (!storedParameter(plane, name) || !record(entry)) return null;
    const { parameter, phase, motion } = entry;
    const parsed = readPlaneParameters({ [name]: parameter }, plane.graphs);
    if (!parsed || !within(phase, [0, 2]) || (motion !== 'playing' && motion !== 'paused' && motion !== 'held'))
      return null;
    tracks[name] = { parameter: parsed[name], phase, motion };
    parameters[name] = parsed[name];
  }
  return readPlaneParameters(parameters, plane.graphs) ? tracks : null;
}

export function applyParameterTracks(
  plane: CoordinatePlaneEl,
  tracks: ParameterTracks,
  elapsedMs: number,
): CoordinatePlaneEl {
  const parameters = { ...plane.parameters };
  for (const [name, track] of Object.entries(tracks)) {
    if (storedParameter(plane, name)) parameters[name] = { ...track.parameter, value: trackValue(track, elapsedMs) };
  }
  return { ...plane, parameters };
}
