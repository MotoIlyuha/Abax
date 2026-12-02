const limits = require('../shared/coordinate-plane-limits.json');

const within = (value, [min, max]) => Number.isFinite(value) && value >= min && value <= max;

/** Та же проверка параметров, что в src/coordinate-plane.ts, для пакетов хаба Electron. */
function validCoordinatePlane(el) {
  const s = el.settings;
  return (
    within(el.x, limits.position) &&
    within(el.y, limits.position) &&
    within(el.w, limits.size) &&
    within(el.h, limits.size) &&
    (el.locked === undefined || typeof el.locked === 'boolean') &&
    s !== null &&
    typeof s === 'object' &&
    !Array.isArray(s) &&
    Object.entries(limits.numbers).every(([key, range]) => within(s[key], range)) &&
    limits.flags.every((key) => typeof s[key] === 'boolean') &&
    limits.colors.every((key) => s[key] === null || (typeof s[key] === 'string' && /^#[\da-f]{6}$/i.test(s[key]))) &&
    (!s.linkedScales || s.scaleX === s.scaleY)
  );
}

module.exports = { validCoordinatePlane };
