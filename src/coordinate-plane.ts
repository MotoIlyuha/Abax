import limits from '../shared/coordinate-plane-limits.json';
import type { CoordinatePlaneEl, CoordinatePlaneSettings } from './types';

interface Point {
  x: number;
  y: number;
}

type Frame = Pick<CoordinatePlaneEl, 'x' | 'y' | 'w' | 'h'>;
type CoordinateTransform = Pick<CoordinatePlaneEl, 'x' | 'y' | 'settings'>;

export const PLANE_CLICK_SIZE = { w: 360, h: 280 };
export const PLANE_BACKGROUND = '#ffffff';
export const PLANE_LIMITS = limits;

function within(value: unknown, [min, max]: number[]): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validPlaneFrame(value: Frame): boolean {
  return (
    within(value.x, limits.position) &&
    within(value.y, limits.position) &&
    within(value.w, limits.size) &&
    within(value.h, limits.size)
  );
}

export function readPlaneSettings(raw: unknown): CoordinatePlaneSettings | null {
  if (!record(raw)) return null;
  const entries = Object.entries(limits.numbers);
  if (
    !entries.every(([key, range]) => within(raw[key], range)) ||
    !limits.flags.every((key) => typeof raw[key] === 'boolean') ||
    !limits.colors.every(
      (key) => raw[key] === null || (typeof raw[key] === 'string' && /^#[\da-f]{6}$/i.test(raw[key])),
    ) ||
    (raw.linkedScales && raw.scaleX !== raw.scaleY)
  )
    return null;
  const keys = [...entries.map(([key]) => key), ...limits.flags, ...limits.colors];
  return Object.fromEntries(keys.map((key) => [key, raw[key]])) as unknown as CoordinatePlaneSettings;
}

export function defaultPlaneSettings({ w, h }: Pick<Frame, 'w' | 'h'>): CoordinatePlaneSettings {
  return {
    originX: w / 2,
    originY: h / 2,
    scaleX: 40,
    scaleY: 40,
    linkedScales: true,
    gridStep: 1,
    labelStep: 1,
    showGrid: true,
    showAxes: true,
    showLabels: true,
    showArrows: true,
    axisColor: null,
    axisWidth: 1.4,
    gridColor: null,
    gridWidth: 0.8,
    gridOpacity: 0.6,
    backgroundColor: PLANE_BACKGROUND,
  };
}

export function fitPlaneFrame(x0: number, y0: number, x1: number, y1: number): Frame {
  const [minPosition, maxPosition] = limits.position;
  const [minSize, maxSize] = limits.size;
  return {
    x: Math.max(minPosition, Math.min(maxPosition, Math.min(x0, x1))),
    y: Math.max(minPosition, Math.min(maxPosition, Math.min(y0, y1))),
    w: Math.max(minSize, Math.min(maxSize, Math.abs(x1 - x0))),
    h: Math.max(minSize, Math.min(maxSize, Math.abs(y1 - y0))),
  };
}

export function createCoordinatePlane(id: string, frame: Frame): CoordinatePlaneEl {
  return { id, type: 'coordinatePlane', ...frame, settings: defaultPlaneSettings(frame) };
}

export function resizeCoordinatePlane(plane: CoordinatePlaneEl, frame: Frame, origin: Point): CoordinatePlaneEl {
  const originX = origin.x - frame.x;
  const originY = origin.y - frame.y;
  if (!within(originX, limits.numbers.originX) || !within(originY, limits.numbers.originY)) return plane;
  return {
    ...plane,
    ...frame,
    settings: { ...plane.settings, originX, originY },
  };
}

export function mathToLocal({ settings }: CoordinateTransform, point: Point): Point {
  return { x: settings.originX + point.x * settings.scaleX, y: settings.originY - point.y * settings.scaleY };
}

export function localToMath({ settings }: CoordinateTransform, point: Point): Point {
  return { x: (point.x - settings.originX) / settings.scaleX, y: (settings.originY - point.y) / settings.scaleY };
}

export function mathToBoard(plane: CoordinateTransform, point: Point): Point {
  const local = mathToLocal(plane, point);
  return { x: plane.x + local.x, y: plane.y + local.y };
}

export function boardToMath(plane: CoordinateTransform, point: Point): Point {
  return localToMath(plane, { x: point.x - plane.x, y: point.y - plane.y });
}

/** Та же математическая точка остаётся под указателем или серединой жеста. */
export function navigatePlane(plane: CoordinatePlaneEl, from: Point, to: Point, zoom: number): CoordinatePlaneSettings {
  const s = plane.settings;
  const [min, max] = limits.numbers.scaleX;
  const lower = min / Math.min(s.scaleX, s.scaleY);
  const upper = max / Math.max(s.scaleX, s.scaleY);
  const factor = Math.min(upper, Math.max(lower, zoom));
  const scaleX = Math.min(max, Math.max(min, s.scaleX * factor));
  const scaleY = Math.min(max, Math.max(min, s.scaleY * factor));
  const originX = s.originX + (to.x - from.x) + (from.x - plane.x - s.originX) * (1 - scaleX / s.scaleX);
  const originY = s.originY + (to.y - from.y) + (from.y - plane.y - s.originY) * (1 - scaleY / s.scaleY);
  if (!within(originX, limits.numbers.originX) || !within(originY, limits.numbers.originY)) return s;
  if (originX === s.originX && originY === s.originY && scaleX === s.scaleX && scaleY === s.scaleY) return s;
  return { ...s, originX, originY, scaleX, scaleY };
}
