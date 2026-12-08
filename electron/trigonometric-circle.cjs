const limits = require('../shared/trigonometric-circle-limits.json');

const DEFAULT_ANIMATION = {
  start: 0,
  end: 2 * Math.PI,
  duration: 8,
  step: 0,
  direction: 'ccw',
  mode: 'loop',
  speed: 1,
};

const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const within = (value, [min, max]) =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const isHexColor = (value) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
const normalizeZero = (value) => (Object.is(value, -0) || Math.abs(value) < 1e-12 ? 0 : value);
const clampTrigAngle = (angle) => {
  const [min, max] = limits.angle;
  return normalizeZero(Math.max(min, Math.min(max, angle)));
};

function validTrigCircleSettings(raw) {
  if (!record(raw)) return false;
  if (
    !limits.units.includes(raw.unit) ||
    !limits.significantAngleFormats.includes(raw.significantAngleFormat) ||
    !limits.valueFormats.includes(raw.valueFormat) ||
    !limits.valuePlacements.includes(raw.valuePlacement)
  ) {
    return false;
  }
  for (const flag of limits.flags) {
    if (typeof raw[flag] !== 'boolean') return false;
  }
  for (const color of limits.colors) {
    if (raw[color] !== null && !isHexColor(raw[color])) return false;
  }
  return true;
}

function validTrigCircleAnimation(raw) {
  if (!record(raw)) return false;
  const expectedKeys = Object.hasOwn(raw, 'speed') ? 7 : 6;
  if (Object.keys(raw).length !== expectedKeys) return false;
  const { start, end, duration, speed, step, direction, mode } = raw;
  return (
    within(start, limits.animation.start) &&
    within(end, limits.animation.end) &&
    within(duration, limits.animation.duration) &&
    within(step, limits.animation.step) &&
    (!Object.hasOwn(raw, 'speed') || (typeof speed === 'number' && limits.animation.speeds.includes(speed))) &&
    limits.animation.directions.includes(direction) &&
    limits.animation.modes.includes(mode)
  );
}

/** Та же проверка параметров, что в src/file.ts и src/trigonometric-circle.ts, для пакетов хаба Electron. */
function validTrigonometricCircle(el) {
  return (
    record(el) &&
    within(el.x, limits.position) &&
    within(el.y, limits.position) &&
    within(el.w, limits.size) &&
    within(el.h, limits.size) &&
    within(el.angle, limits.angle) &&
    (el.locked === undefined || typeof el.locked === 'boolean') &&
    (el.color === undefined || isHexColor(el.color)) &&
    (el.width === undefined || within(el.width, limits.borderWidth)) &&
    validTrigCircleSettings(el.settings) &&
    (el.animation === undefined || validTrigCircleAnimation(el.animation))
  );
}

function trigAnimationEndpoints(animation) {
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

function trigTrackPhase(track, elapsedMs) {
  const phase =
    track.phase +
    (track.motion === 'playing'
      ? (Math.max(0, elapsedMs) * (track.animation.speed ?? 1)) / 1000 / track.animation.duration
      : 0);
  if (track.animation.mode === 'once') return Math.min(1, phase);
  return phase % (track.animation.mode === 'alternate' ? 2 : 1);
}

function trigTrackAngle(track, elapsedMs) {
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
  if (step > 0 || phase === 0 || phase === 1) {
    const k = Math.round(clean / (Math.PI / 12));
    if (Math.abs(clean - k * (Math.PI / 12)) < 1e-9) {
      return clampTrigAngle(k === 0 ? 0 : k * (Math.PI / 12));
    }
  }
  return clampTrigAngle(clean);
}

function readTrigTracks(raw) {
  if (!record(raw) || Object.keys(raw).length !== 1 || !record(raw.angle)) return null;
  const { angle, animation, phase, motion } = raw.angle;
  if (
    !within(angle, limits.angle) ||
    !validTrigCircleAnimation(animation) ||
    !within(phase, [0, 2]) ||
    (motion !== 'playing' && motion !== 'paused' && motion !== 'held')
  ) {
    return null;
  }
  return {
    angle: {
      angle,
      animation: {
        start: animation.start,
        end: animation.end,
        duration: animation.duration,
        step: animation.step,
        direction: animation.direction,
        mode: animation.mode,
        ...(typeof animation.speed === 'number' && { speed: animation.speed }),
      },
      phase,
      motion,
    },
  };
}

function applyTrigTracks(circle, tracks, elapsedMs) {
  const track = tracks.angle;
  const nextAngle = trigTrackAngle(track, elapsedMs);
  const isDefaultAnim =
    track.animation.start === DEFAULT_ANIMATION.start &&
    track.animation.end === DEFAULT_ANIMATION.end &&
    track.animation.duration === DEFAULT_ANIMATION.duration &&
    track.animation.step === DEFAULT_ANIMATION.step &&
    track.animation.direction === DEFAULT_ANIMATION.direction &&
    track.animation.mode === DEFAULT_ANIMATION.mode &&
    (track.animation.speed ?? 1) === (DEFAULT_ANIMATION.speed ?? 1);
  if (!circle.animation && isDefaultAnim) {
    return { ...circle, angle: nextAngle };
  }
  return { ...circle, angle: nextAngle, animation: track.animation };
}

module.exports = {
  validTrigCircleSettings,
  validTrigCircleAnimation,
  validTrigonometricCircle,
  readTrigTracks,
  applyTrigTracks,
};
