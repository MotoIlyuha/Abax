import limits from '../shared/trigonometric-circle-limits.json';
import {
  DEFAULT_TRIG_ANGLE,
  DEFAULT_TRIG_ANIMATION,
  TRIG_BACKGROUND,
  clampTrigAngle,
  normalizeZero,
} from './trigonometric-circle-math';
import type { TrigonometricCircleAnimation, TrigonometricCircleEl, TrigonometricCircleSettings } from './types';

type Frame = Pick<TrigonometricCircleEl, 'x' | 'y' | 'w' | 'h'>;

export const TRIG_LIMITS = limits;

function within(value: unknown, [min, max]: readonly number[]): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
}

export function validTrigCircleFrame(value: Frame): boolean {
  return (
    within(value.x, limits.position) &&
    within(value.y, limits.position) &&
    within(value.w, limits.size) &&
    within(value.h, limits.size)
  );
}

export function defaultTrigCircleSettings(): TrigonometricCircleSettings {
  return {
    unit: 'deg',
    significantAngleFormat: 'rad',
    valueFormat: 'exact',
    valuePlacement: 'auto',
    showAxes: true,
    showAxisArrowsAndLabels: true,
    showGrid: false,
    showRadiusVector: true,
    showPoint: true,
    showAngleArc: true,
    showAngleLabel: true,
    showSignificantAngles: false,
    showQuadrants: false,
    showRightTriangle: false,
    showPointCoords: false,
    showFunctionProjections: true,
    showFunctionValues: true,
    showSin: false,
    showCos: false,
    showTg: false,
    showCtg: false,
    snapToSignificant: true,
    circleColor: null,
    axisColor: null,
    gridColor: null,
    radiusColor: '#235ccc',
    sinColor: '#b33468',
    cosColor: '#147959',
    tgColor: '#a65308',
    ctgColor: '#7047a8',
    backgroundColor: TRIG_BACKGROUND,
  };
}

export function defaultTrigCircleAnimation(): TrigonometricCircleAnimation {
  return { ...DEFAULT_TRIG_ANIMATION };
}

export function readTrigCircleSettings(raw: unknown): TrigonometricCircleSettings | null {
  if (!record(raw)) return null;
  if (
    !limits.units.includes(raw.unit as string) ||
    !limits.significantAngleFormats.includes(raw.significantAngleFormat as string) ||
    !limits.valueFormats.includes(raw.valueFormat as string) ||
    !limits.valuePlacements.includes(raw.valuePlacement as string)
  ) {
    return null;
  }
  for (const flag of limits.flags) {
    if (typeof raw[flag] !== 'boolean') return null;
  }
  for (const color of limits.colors) {
    if (raw[color] !== null && !isHexColor(raw[color])) return null;
  }
  const out: Record<string, unknown> = {
    unit: raw.unit,
    significantAngleFormat: raw.significantAngleFormat,
    valueFormat: raw.valueFormat,
    valuePlacement: raw.valuePlacement,
  };
  for (const flag of limits.flags) out[flag] = raw[flag];
  for (const color of limits.colors) out[color] = raw[color];
  return out as unknown as TrigonometricCircleSettings;
}

export function readTrigCircleAnimation(raw: unknown): TrigonometricCircleAnimation | null {
  if (!record(raw)) return null;
  const expectedKeys = Object.hasOwn(raw, 'speed') ? 7 : 6;
  if (Object.keys(raw).length !== expectedKeys) return null;
  const { start, end, duration, speed, step, direction, mode } = raw;
  if (
    !within(start, limits.animation.start) ||
    !within(end, limits.animation.end) ||
    !within(duration, limits.animation.duration) ||
    !within(step, limits.animation.step) ||
    (Object.hasOwn(raw, 'speed') && (typeof speed !== 'number' || !limits.animation.speeds.includes(speed))) ||
    !limits.animation.directions.includes(direction as string) ||
    !limits.animation.modes.includes(mode as string)
  ) {
    return null;
  }
  return {
    start,
    end,
    duration,
    step,
    direction: direction as TrigonometricCircleAnimation['direction'],
    mode: mode as TrigonometricCircleAnimation['mode'],
    ...(typeof speed === 'number' && { speed }),
  };
}

export function fitTrigCircleFrame(x0: number, y0: number, x1: number, y1: number): Frame {
  const [minPosition, maxPosition] = limits.position;
  const [minSize, maxSize] = limits.size;
  return {
    x: Math.max(minPosition, Math.min(maxPosition, Math.min(x0, x1))),
    y: Math.max(minPosition, Math.min(maxPosition, Math.min(y0, y1))),
    w: Math.max(minSize, Math.min(maxSize, Math.abs(x1 - x0))),
    h: Math.max(minSize, Math.min(maxSize, Math.abs(y1 - y0))),
  };
}

export function createTrigonometricCircle(id: string, frame: Frame): TrigonometricCircleEl {
  return {
    id,
    type: 'trigonometricCircle',
    ...frame,
    angle: DEFAULT_TRIG_ANGLE,
    settings: defaultTrigCircleSettings(),
  };
}

export function resizeTrigonometricCircle(circle: TrigonometricCircleEl, frame: Frame): TrigonometricCircleEl {
  if (!validTrigCircleFrame(frame)) return circle;
  return { ...circle, ...frame };
}

export function trigCircleAnimationOf(circle: Pick<TrigonometricCircleEl, 'animation'>): TrigonometricCircleAnimation {
  return circle.animation ?? defaultTrigCircleAnimation();
}

export interface TrigPlaybackTrack {
  angle: number;
  animation: TrigonometricCircleAnimation;
  phase: number;
  motion: 'playing' | 'paused' | 'held';
}

export interface TrigPlaybackTracks {
  angle: TrigPlaybackTrack;
}

export function trigAnimationEndpoints(animation: TrigonometricCircleAnimation): { from: number; to: number } {
  let from = animation.start;
  let to = animation.end;
  if (Math.abs(to - from) < 1e-9) {
    to = from + (animation.direction === 'cw' ? -2 * Math.PI : 2 * Math.PI);
  } else if (animation.direction === 'cw' && to > from) {
    from = animation.end;
    to = animation.start;
  } else if (animation.direction === 'ccw' && to < from) {
    from = animation.end;
    to = animation.start;
  }
  return { from, to };
}

export function trigTrackPhase(track: TrigPlaybackTrack, elapsedMs: number): number {
  const phase =
    track.phase +
    (track.motion === 'playing'
      ? (Math.max(0, elapsedMs) * (track.animation.speed ?? 1)) / 1000 / track.animation.duration
      : 0);
  if (track.animation.mode === 'once') return Math.min(1, phase);
  return phase % (track.animation.mode === 'alternate' ? 2 : 1);
}

export function trigPhaseForAngle(angle: number, animation: TrigonometricCircleAnimation): number {
  const { from, to } = trigAnimationEndpoints(animation);
  const span = to - from;
  if (Math.abs(span) < 1e-9) return 0;
  const raw = (angle - from) / span;
  return Math.max(0, Math.min(1, raw));
}

export function trigTrackAngle(track: TrigPlaybackTrack, elapsedMs: number): number {
  if (track.motion === 'held') return clampTrigAngle(track.angle);
  const phase = trigTrackPhase(track, elapsedMs);
  const { from, to } = trigAnimationEndpoints(track.animation);
  const t = phase <= 1 ? phase : 2 - phase;
  let angle = from + (to - from) * t;
  const step = track.animation.step;
  if (step > 0) {
    const dir = to >= from ? 1 : -1;
    const dist = Math.abs(angle - from);
    const quantized = Math.round(dist / step) * step;
    angle = from + dir * Math.min(Math.abs(to - from), quantized);
  }
  const clean = normalizeZero(angle);
  // Канонизируем точные кратные π/12 на границах или при дискретном шаге
  if (step > 0 || phase === 0 || phase === 1) {
    const k = Math.round(clean / (Math.PI / 12));
    if (Math.abs(clean - k * (Math.PI / 12)) < 1e-9) {
      return clampTrigAngle(k === 0 ? 0 : k * (Math.PI / 12));
    }
  }
  return clampTrigAngle(clean);
}

export function advanceTrigTracks(tracks: TrigPlaybackTracks, elapsedMs: number): TrigPlaybackTracks {
  const track = tracks.angle;
  return {
    angle: {
      ...track,
      phase: trigTrackPhase(track, elapsedMs),
      angle: trigTrackAngle(track, elapsedMs),
    },
  };
}

export function readTrigTracks(raw: unknown): TrigPlaybackTracks | null {
  if (!record(raw) || Object.keys(raw).length !== 1 || !record(raw.angle)) return null;
  const { angle, animation, phase, motion } = raw.angle;
  const parsedAnim = readTrigCircleAnimation(animation);
  if (
    !within(angle, limits.angle) ||
    !parsedAnim ||
    !within(phase, [0, 2]) ||
    (motion !== 'playing' && motion !== 'paused' && motion !== 'held')
  ) {
    return null;
  }
  return {
    angle: {
      angle,
      animation: parsedAnim,
      phase,
      motion,
    },
  };
}

export function applyTrigTracks(
  circle: TrigonometricCircleEl,
  tracks: TrigPlaybackTracks,
  elapsedMs: number,
): TrigonometricCircleEl {
  const track = tracks.angle;
  const nextAngle = trigTrackAngle(track, elapsedMs);
  const def = defaultTrigCircleAnimation();
  const isDefaultAnim =
    track.animation.start === def.start &&
    track.animation.end === def.end &&
    track.animation.duration === def.duration &&
    track.animation.step === def.step &&
    track.animation.direction === def.direction &&
    track.animation.mode === def.mode &&
    (track.animation.speed ?? 1) === (def.speed ?? 1);
  if (!circle.animation && isDefaultAnim) {
    return { ...circle, angle: nextAngle };
  }
  return { ...circle, angle: nextAngle, animation: track.animation };
}
