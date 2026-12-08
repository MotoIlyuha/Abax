import limits from '../shared/trigonometric-circle-limits.json';
import type {
  TrigonometricCircleAnimation,
  TrigonometricCircleEl,
  TrigonometricCircleUnit,
  TrigonometricCircleValueFormat,
} from './types';

export interface Point {
  x: number;
  y: number;
}

export type TrigFuncName = 'sin' | 'cos' | 'tg' | 'ctg';

export interface ExactScalar {
  numeric: number;
  latex: string;
  plain: string;
}

export type TrigValueResult =
  | { kind: 'exact'; numeric: number; latex: string; plain: string }
  | { kind: 'approx'; numeric: number; latex: string; plain: string }
  | { kind: 'undefined'; plain: 'Не определён' };

export interface StandardAngleEntry {
  index: number;
  twelfths: number;
  deg: number;
  rad: number;
  radLatex: string;
  radPlain: string;
  sin: ExactScalar;
  cos: ExactScalar;
  tg: ExactScalar | null;
  ctg: ExactScalar | null;
}

export const TRIG_CLICK_SIZE = { w: 380, h: 380 };
export const TRIG_RADIUS_RATIO = 0.3;
export const TRIG_BACKGROUND = '#ffffff';
export const DEFAULT_TRIG_ANGLE = Math.PI / 6;
export const SNAP_THRESHOLD_RAD = (4.5 * Math.PI) / 180;
export const DEFAULT_TRIG_ANIMATION: Readonly<TrigonometricCircleAnimation> = {
  start: 0,
  end: 2 * Math.PI,
  duration: 8,
  speed: 1,
  step: 0,
  direction: 'ccw',
  mode: 'loop',
};

const PI_12 = Math.PI / 12;
const EXACT_EPS = 1e-9;
const ASYMPTOTE_EPS = 1e-9;

const S0: ExactScalar = { numeric: 0, latex: '0', plain: '0' };
const S1: ExactScalar = { numeric: 1, latex: '1', plain: '1' };
const SM1: ExactScalar = { numeric: -1, latex: '-1', plain: '−1' };
const SHALF: ExactScalar = { numeric: 0.5, latex: '\\tfrac{1}{2}', plain: '1/2' };
const SMHALF: ExactScalar = { numeric: -0.5, latex: '-\\tfrac{1}{2}', plain: '−1/2' };
const SSQRT2_2: ExactScalar = { numeric: Math.SQRT1_2, latex: '\\tfrac{\\sqrt{2}}{2}', plain: '√2/2' };
const SMSQRT2_2: ExactScalar = { numeric: -Math.SQRT1_2, latex: '-\\tfrac{\\sqrt{2}}{2}', plain: '−√2/2' };
const SSQRT3_2: ExactScalar = { numeric: Math.sqrt(3) / 2, latex: '\\tfrac{\\sqrt{3}}{2}', plain: '√3/2' };
const SMSQRT3_2: ExactScalar = { numeric: -Math.sqrt(3) / 2, latex: '-\\tfrac{\\sqrt{3}}{2}', plain: '−√3/2' };
const SSQRT3: ExactScalar = { numeric: Math.sqrt(3), latex: '\\sqrt{3}', plain: '√3' };
const SMSQRT3: ExactScalar = { numeric: -Math.sqrt(3), latex: '-\\sqrt{3}', plain: '−√3' };
const SSQRT3_3: ExactScalar = { numeric: Math.sqrt(3) / 3, latex: '\\tfrac{\\sqrt{3}}{3}', plain: '√3/3' };
const SMSQRT3_3: ExactScalar = { numeric: -Math.sqrt(3) / 3, latex: '-\\tfrac{\\sqrt{3}}{3}', plain: '−√3/3' };

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

/** Форматирует точное числовое кратное k * π / 12 в LaTeX и plain-текст. */
export function formatExactRadian(twelfths: number): { latex: string; plain: string } {
  const k = Math.round(twelfths);
  if (k === 0) return { latex: '0', plain: '0' };
  const sign = k < 0 ? -1 : 1;
  const g = gcd(k, 12);
  const num = Math.abs(k) / g;
  const den = 12 / g;
  const signLatex = sign < 0 ? '-' : '';
  const signPlain = sign < 0 ? '−' : '';
  const coeff = num === 1 ? '' : String(num);
  if (den === 1) {
    return {
      latex: `${signLatex}${coeff}\\pi`,
      plain: `${signPlain}${coeff}π`,
    };
  }
  return {
    latex: `${signLatex}\\tfrac{${coeff}\\pi}{${den}}`,
    plain: `${signPlain}${coeff}π/${den}`,
  };
}

/** 16 уникальных стандартных углов единичной окружности (0° и 360° — одна точка). */
export const STANDARD_ANGLES: readonly StandardAngleEntry[] = [
  { twelfths: 0, deg: 0, sin: S0, cos: S1, tg: S0, ctg: null },
  { twelfths: 2, deg: 30, sin: SHALF, cos: SSQRT3_2, tg: SSQRT3_3, ctg: SSQRT3 },
  { twelfths: 3, deg: 45, sin: SSQRT2_2, cos: SSQRT2_2, tg: S1, ctg: S1 },
  { twelfths: 4, deg: 60, sin: SSQRT3_2, cos: SHALF, tg: SSQRT3, ctg: SSQRT3_3 },
  { twelfths: 6, deg: 90, sin: S1, cos: S0, tg: null, ctg: S0 },
  { twelfths: 8, deg: 120, sin: SSQRT3_2, cos: SMHALF, tg: SMSQRT3, ctg: SMSQRT3_3 },
  { twelfths: 9, deg: 135, sin: SSQRT2_2, cos: SMSQRT2_2, tg: SM1, ctg: SM1 },
  { twelfths: 10, deg: 150, sin: SHALF, cos: SMSQRT3_2, tg: SMSQRT3_3, ctg: SMSQRT3 },
  { twelfths: 12, deg: 180, sin: S0, cos: SM1, tg: S0, ctg: null },
  { twelfths: 14, deg: 210, sin: SMHALF, cos: SMSQRT3_2, tg: SSQRT3_3, ctg: SSQRT3 },
  { twelfths: 15, deg: 225, sin: SMSQRT2_2, cos: SMSQRT2_2, tg: S1, ctg: S1 },
  { twelfths: 16, deg: 240, sin: SMSQRT3_2, cos: SMHALF, tg: SSQRT3, ctg: SSQRT3_3 },
  { twelfths: 18, deg: 270, sin: SM1, cos: S0, tg: null, ctg: S0 },
  { twelfths: 20, deg: 300, sin: SMSQRT3_2, cos: SHALF, tg: SMSQRT3, ctg: SMSQRT3_3 },
  { twelfths: 21, deg: 315, sin: SMSQRT2_2, cos: SSQRT2_2, tg: SM1, ctg: SM1 },
  { twelfths: 22, deg: 330, sin: SMHALF, cos: SSQRT3_2, tg: SMSQRT3_3, ctg: SMSQRT3 },
].map((entry, index) => {
  const radFmt = formatExactRadian(entry.twelfths);
  return {
    ...entry,
    index,
    rad: entry.twelfths * PI_12,
    radLatex: radFmt.latex,
    radPlain: radFmt.plain,
  };
});

const STANDARD_BY_TWELFTHS = new Map<number, StandardAngleEntry>(
  STANDARD_ANGLES.map((entry) => [entry.twelfths, entry]),
);

/** Быстрые углы для кнопок выбора в ПП управления углом (включая 360°). */
export const QUICK_ANGLES: readonly { deg: number; rad: number; radPlain: string }[] = [
  ...STANDARD_ANGLES.map((a) => ({ deg: a.deg, rad: a.rad, radPlain: a.radPlain })),
  { deg: 360, rad: 2 * Math.PI, radPlain: '2π' },
];

export function trigCircleRadius(circle: Pick<TrigonometricCircleEl, 'w' | 'h'>): number {
  return Math.min(circle.w, circle.h) * TRIG_RADIUS_RATIO;
}

export function trigCircleCenter(circle: Pick<TrigonometricCircleEl, 'w' | 'h'>): Point {
  return { x: circle.w / 2, y: circle.h / 2 };
}

export function trigMathToLocal(circle: Pick<TrigonometricCircleEl, 'w' | 'h'>, point: Point): Point {
  const r = trigCircleRadius(circle);
  return { x: circle.w / 2 + point.x * r, y: circle.h / 2 - point.y * r };
}

export function trigLocalToMath(circle: Pick<TrigonometricCircleEl, 'w' | 'h'>, point: Point): Point {
  const r = trigCircleRadius(circle);
  if (!(r > 0)) return { x: 0, y: 0 };
  return { x: (point.x - circle.w / 2) / r, y: (circle.h / 2 - point.y) / r };
}

export function trigMathToBoard(circle: Pick<TrigonometricCircleEl, 'x' | 'y' | 'w' | 'h'>, point: Point): Point {
  const local = trigMathToLocal(circle, point);
  return { x: circle.x + local.x, y: circle.y + local.y };
}

export function trigBoardToMath(circle: Pick<TrigonometricCircleEl, 'x' | 'y' | 'w' | 'h'>, point: Point): Point {
  return trigLocalToMath(circle, { x: point.x - circle.x, y: point.y - circle.y });
}

export function normalizeZero(value: number): number {
  return Math.abs(value) < 1e-12 ? 0 : value;
}

export function clampTrigAngle(rad: number): number {
  const [min, max] = limits.angle;
  return normalizeZero(Math.max(min, Math.min(max, rad)));
}

/**
 * Обновляет угол непрерывно по кратчайшей дуге, сохраняя число полных оборотов
 * и исключая скачки при переходе через положительную полуось X.
 */
export function updateContinuousAngle(prevRad: number, pointerRad: number): number {
  const delta = Math.atan2(Math.sin(pointerRad - prevRad), Math.cos(pointerRad - prevRad));
  return clampTrigAngle(prevRad + delta);
}

/**
 * Возвращает целое число двенадцатых долей π, если угол совпадает со стандартным
 * табличным значением с высокой точностью. Приближённые углы (например, 59,99°) отклоняются.
 */
export function exactTwelfths(rad: number): number | null {
  if (!Number.isFinite(rad)) return null;
  const k = Math.round(rad / PI_12);
  if (Math.abs(rad - k * PI_12) > EXACT_EPS) return null;
  const mod = ((k % 24) + 24) % 24;
  return STANDARD_BY_TWELFTHS.has(mod) ? k : null;
}

/**
 * Привязывает угол к ближайшему стандартному углу на текущем обороте,
 * если отклонение не превышает threshold.
 */
export function snapAngleToSignificant(
  rawRad: number,
  threshold = SNAP_THRESHOLD_RAD,
): { angle: number; snapped: boolean; entry: StandardAngleEntry | null } {
  const baseTurns = Math.floor(rawRad / (2 * Math.PI));
  let bestAngle = rawRad;
  let bestDist = Infinity;
  let bestEntry: StandardAngleEntry | null = null;
  for (let turnOffset = -1; turnOffset <= 1; turnOffset++) {
    const turn = baseTurns + turnOffset;
    for (const entry of STANDARD_ANGLES) {
      const candidate = turn * 2 * Math.PI + entry.rad;
      const dist = Math.abs(rawRad - candidate);
      if (dist < bestDist) {
        bestDist = dist;
        bestAngle = candidate;
        bestEntry = entry;
      }
    }
  }
  if (bestDist <= threshold && bestEntry) {
    return { angle: clampTrigAngle(bestAngle), snapped: true, entry: bestEntry };
  }
  return { angle: rawRad, snapped: false, entry: null };
}

const decimalFmt = new Intl.NumberFormat('ru', { useGrouping: false, maximumFractionDigits: 3 });
const angleDegFmt = new Intl.NumberFormat('ru', { useGrouping: false, maximumFractionDigits: 1 });
const angleRadFmt = new Intl.NumberFormat('ru', { useGrouping: false, maximumFractionDigits: 2 });

export function formatRuNumber(value: number, formatter = decimalFmt, maxDigits = 3): string {
  const scale = 10 ** maxDigits;
  const rounded = Math.round(value * scale) / scale;
  const clean = Math.abs(rounded) < 1 / (scale * 2) ? 0 : rounded;
  return formatter.format(clean).replace(/^-/, '−');
}

function approxScalarResult(value: number): TrigValueResult {
  const clean = normalizeZero(value);
  const roundedStr = formatRuNumber(clean, decimalFmt, 3);
  const latexNum = roundedStr.replace('−', '-');
  return {
    kind: 'approx',
    numeric: clean,
    latex: `\\approx ${latexNum}`,
    plain: `≈ ${roundedStr}`,
  };
}

function decimalResult(value: number, exactNumeric?: number): TrigValueResult {
  const target = exactNumeric !== undefined ? exactNumeric : value;
  const clean = normalizeZero(target);
  const isCleanHalf = Math.abs(Math.abs(clean) - 0.5) < 1e-12;
  const isCleanInt = Math.abs(clean - Math.round(clean)) < 1e-12 && Math.abs(Math.round(clean)) <= 1;
  if (exactNumeric !== undefined && (isCleanHalf || isCleanInt)) {
    const text = formatRuNumber(clean, decimalFmt, 1);
    return {
      kind: 'exact',
      numeric: clean,
      latex: text.replace('−', '-'),
      plain: text,
    };
  }
  const text = formatRuNumber(clean, decimalFmt, 3);
  return {
    kind: 'approx',
    numeric: clean,
    latex: `\\approx ${text.replace('−', '-')}`,
    plain: `≈ ${text}`,
  };
}

export interface EvaluatedTrigValues {
  sin: TrigValueResult;
  cos: TrigValueResult;
  tg: TrigValueResult;
  ctg: TrigValueResult;
  isStandard: boolean;
  standardEntry: StandardAngleEntry | null;
  sinNum: number;
  cosNum: number;
  tgNum: number | null;
  ctgNum: number | null;
}

/**
 * Вычисляет точные (для табличных углов) или приближённые значения sin, cos, tg, ctg.
 * Не выдаёт приближённые значения за точные и не выводит −0 / 0,499999999.
 */
export function evaluateTrigValues(rad: number, format: TrigonometricCircleValueFormat): EvaluatedTrigValues {
  const k = exactTwelfths(rad);
  const mod = k !== null ? ((k % 24) + 24) % 24 : null;
  const std = mod !== null ? (STANDARD_BY_TWELFTHS.get(mod) ?? null) : null;

  const sinNum = std ? std.sin.numeric : normalizeZero(Math.sin(rad));
  const cosNum = std ? std.cos.numeric : normalizeZero(Math.cos(rad));
  const tgDefined = std ? std.tg !== null : Math.abs(cosNum) >= ASYMPTOTE_EPS;
  const ctgDefined = std ? std.ctg !== null : Math.abs(sinNum) >= ASYMPTOTE_EPS;
  const tgNum = tgDefined ? (std ? std.tg!.numeric : normalizeZero(sinNum / cosNum)) : null;
  const ctgNum = ctgDefined ? (std ? std.ctg!.numeric : normalizeZero(cosNum / sinNum)) : null;

  const toResult = (exact: ExactScalar | null, numeric: number | null): TrigValueResult => {
    if (numeric === null) return { kind: 'undefined', plain: 'Не определён' };
    if (format === 'decimal') return decimalResult(numeric, exact?.numeric);
    if (std && exact) {
      return { kind: 'exact', numeric: exact.numeric, latex: exact.latex, plain: exact.plain };
    }
    return approxScalarResult(numeric);
  };

  return {
    sin: toResult(std?.sin ?? null, sinNum),
    cos: toResult(std?.cos ?? null, cosNum),
    tg: toResult(std?.tg ?? null, tgNum),
    ctg: toResult(std?.ctg ?? null, ctgNum),
    isStandard: std !== null,
    standardEntry: std,
    sinNum,
    cosNum,
    tgNum,
    ctgNum,
  };
}

export interface AngleDisplayInfo {
  degText: string;
  radText: string;
  radLatex: string | null;
  primaryText: string;
  primaryLatex: string | null;
  turns: number;
  isExact: boolean;
}

export function formatAngleDisplay(rad: number, unit: TrigonometricCircleUnit): AngleDisplayInfo {
  const k = exactTwelfths(rad);
  const isExact = k !== null;
  const turns = Math.trunc(normalizeZero(rad) / (2 * Math.PI));
  const deg = isExact ? k * 15 : normalizeZero((rad * 180) / Math.PI);
  const degText = (isExact ? String(deg).replace(/^-/, '−') : formatRuNumber(deg, angleDegFmt, 1)) + '°';

  let radText: string;
  let radLatex: string | null = null;
  if (isExact) {
    const fmt = formatExactRadian(k);
    radText = fmt.plain;
    radLatex = fmt.latex;
  } else {
    const piMult = normalizeZero(rad / Math.PI);
    if (Math.abs(piMult) >= 0.05) {
      radText = `≈ ${formatRuNumber(rad, angleRadFmt, 2)} рад`;
    } else {
      radText = `${formatRuNumber(rad, angleRadFmt, 2)} рад`;
    }
  }

  return {
    degText,
    radText,
    radLatex,
    primaryText: unit === 'deg' ? degText : radText,
    primaryLatex: unit === 'deg' ? null : radLatex,
    turns,
    isExact,
  };
}

/**
 * Отсекает бесконечную прямую, проходящую через (x0, y0) в направлении (dx, dy),
 * по прямоугольнику [0, w] × [0, h] (алгоритм Ляна-Барски).
 */
export function clipLineToBox(
  x0: number,
  y0: number,
  dx: number,
  dy: number,
  w: number,
  h: number,
): { x0: number; y0: number; x1: number; y1: number } | null {
  if (!(w > 0 && h > 0) || (Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12)) return null;
  let t0 = -1e9;
  let t1 = 1e9;
  const checks: readonly [number, number][] = [
    [-dx, x0],
    [dx, w - x0],
    [-dy, y0],
    [dy, h - y0],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  if (t0 > t1) return null;
  return {
    x0: x0 + t0 * dx,
    y0: y0 + t0 * dy,
    x1: x0 + t1 * dx,
    y1: y0 + t1 * dy,
  };
}

/**
 * Отсекает отрезок (x0, y0)-(x1, y1) по прямоугольнику [0, w] × [0, h].
 * Возвращает также признак обрезанности конца (x1, y1) для индикации выхода за границу.
 */
export function clipSegmentToBox(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  w: number,
  h: number,
): { x0: number; y0: number; x1: number; y1: number; endClipped: boolean } | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const checks: readonly [number, number][] = [
    [-dx, x0],
    [dx, w - x0],
    [-dy, y0],
    [dy, h - y0],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  if (t0 > t1) return null;
  return {
    x0: x0 + t0 * dx,
    y0: y0 + t0 * dy,
    x1: x0 + t1 * dx,
    y1: y0 + t1 * dy,
    endClipped: t1 < 1 - 1e-6,
  };
}
