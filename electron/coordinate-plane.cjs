const limits = require('../shared/coordinate-plane-limits.json');
const graphLimits = require('../shared/coordinate-plane-graph-limits.json');
const planeGraphs = (el) => (el?.type === 'coordinatePlane' ? (el.graphs ?? []) : []);

const within = (value, [min, max]) => Number.isFinite(value) && value >= min && value <= max;

function validPlaneGraphs(raw) {
  if (raw === undefined) return true;
  if (!Array.isArray(raw) || raw.length > graphLimits.count) return false;
  const ids = new Set();
  for (const graph of raw) {
    if (!graph || typeof graph !== 'object' || Object.keys(graph).length !== 6) return false;
    const { id, latex, color, width, style, visible } = graph;
    if (
      typeof id !== 'string' ||
      id.length > graphLimits.idLength ||
      !/^[\w-]+$/.test(id) ||
      ids.has(id) ||
      typeof latex !== 'string' ||
      latex.length > graphLimits.latexLength ||
      !latex.trim() ||
      typeof color !== 'string' ||
      !/^#[\da-f]{6}$/i.test(color) ||
      !within(width, graphLimits.width) ||
      !graphLimits.styles.includes(style) ||
      typeof visible !== 'boolean'
    )
      return false;
    ids.add(id);
  }
  return true;
}

/** Та же проверка параметров, что в src/coordinate-plane.ts, для пакетов хаба Electron. */
function validCoordinatePlane(el) {
  const s = el.settings;
  return (
    validPlaneGraphs(el.graphs) &&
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

module.exports = { validCoordinatePlane, planeGraphs };
