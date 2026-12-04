import limits from '../shared/coordinate-plane-parameter-limits.json';
import type { CoordinatePlaneEl, Element, PlaneParameter } from './types';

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

export function readPlaneParameters(raw: unknown): Record<string, PlaneParameter> | null {
  if (!record(raw)) return null;
  const entries = Object.entries(raw);
  if (!entries.length || entries.length > limits.count) return null;
  const parameters: Record<string, PlaneParameter> = {};
  for (const [name, data] of entries) {
    if (!PARAMETER_SYMBOL.test(name) || !record(data) || Object.keys(data).length !== 6) return null;
    const { value, min, max, step, duration, mode } = data;
    if (
      !within(min, limits.value) ||
      !within(max, limits.value) ||
      max <= min ||
      !within(value, [min, max]) ||
      !within(step, limits.step) ||
      step > max - min ||
      !within(duration, limits.duration) ||
      (mode !== 'once' && mode !== 'loop' && mode !== 'alternate')
    )
      return null;
    parameters[name] = { value, min, max, step, duration, mode };
  }
  return parameters;
}

export function planeParameters(el: Element | undefined): CoordinatePlaneEl['parameters'] {
  return el?.type === 'coordinatePlane' ? el.parameters : undefined;
}

export function withPlaneParameters(plane: CoordinatePlaneEl, names: readonly string[]): CoordinatePlaneEl {
  const { parameters, ...rest } = plane;
  return names.length
    ? {
        ...rest,
        parameters: Object.fromEntries(names.map((name) => [name, parameters?.[name] ?? { ...DEFAULT_PARAMETER }])),
      }
    : rest;
}

export interface ParameterTrack {
  parameter: PlaneParameter;
  phase: number;
  motion: 'playing' | 'paused' | 'held';
}

export type ParameterTracks = Record<string, ParameterTrack>;

export function trackPhase(track: ParameterTrack, elapsedMs: number): number {
  const phase =
    track.phase + (track.motion === 'playing' ? Math.max(0, elapsedMs) / 1000 / track.parameter.duration : 0);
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
  if (!entries.length || entries.length > limits.count) return null;
  const tracks: ParameterTracks = {};
  for (const [name, entry] of entries) {
    if (!Object.hasOwn(plane.parameters, name) || !record(entry)) return null;
    const { parameter, phase, motion } = entry;
    const parsed = readPlaneParameters({ [name]: parameter });
    if (!parsed || !within(phase, [0, 2]) || (motion !== 'playing' && motion !== 'paused' && motion !== 'held'))
      return null;
    tracks[name] = { parameter: parsed[name], phase, motion };
  }
  return tracks;
}

export function applyParameterTracks(
  plane: CoordinatePlaneEl,
  tracks: ParameterTracks,
  elapsedMs: number,
): CoordinatePlaneEl {
  const parameters = { ...plane.parameters };
  for (const [name, track] of Object.entries(tracks)) {
    if (Object.hasOwn(parameters, name)) parameters[name] = { ...track.parameter, value: trackValue(track, elapsedMs) };
  }
  return { ...plane, parameters };
}
