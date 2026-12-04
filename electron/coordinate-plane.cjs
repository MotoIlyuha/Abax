const limits = require('../shared/coordinate-plane-limits.json');
const graphLimits = require('../shared/coordinate-plane-graph-limits.json');
const planeGraphs = (el) => (el?.type === 'coordinatePlane' ? (el.graphs ?? []) : []);

const planePointOptions = (el) => (el?.type === 'coordinatePlane' ? el.significantPoints : undefined);
const parameterLimits = require('../shared/coordinate-plane-parameter-limits.json');
const parameterSymbol = new RegExp(parameterLimits.symbol);
const planeParameters = (el) => (el?.type === 'coordinatePlane' ? el.parameters : undefined);
const planeGraphState = (el) => [
  planeGraphs(el),
  planePointOptions(el),
  planeParameters(el),
  el?.type === 'coordinatePlane' && el.graphLegend === true,
  el?.type === 'coordinatePlane' ? el.graphLegendScale : undefined,
];
const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

function validPlanePointOptions(raw, graphs) {
  if (raw === undefined) return true;
  if (!graphs?.length || !record(raw) || !Object.keys(raw).length) return false;
  return Object.entries(raw).every(([key, value]) => {
    if (key !== 'graphs') return ['intersections', 'coordinates'].includes(key) && value === true;
    return (
      record(value) &&
      Object.keys(value).length > 0 &&
      Object.entries(value).every(
        ([id, flags]) =>
          graphs.some((graph) => graph.id === id) &&
          record(flags) &&
          Object.keys(flags).length > 0 &&
          Object.entries(flags).every(
            ([flag, enabled]) => ['roots', 'yIntercept', 'extrema'].includes(flag) && enabled === true,
          ),
      )
    );
  });
}

const within = (value, [min, max]) => Number.isFinite(value) && value >= min && value <= max;

function splitParameterKey(key) {
  const separator = key.indexOf(':');
  return separator <= 0 ? ['', key] : [key.slice(0, separator), key.slice(separator + 1)];
}

function storedParameter(plane, key) {
  const parameters = plane.parameters;
  if (!parameters) return;
  if (Object.hasOwn(parameters, key)) return parameters[key];
  const [scope, name] = splitParameterKey(key);
  if (scope && plane.graphs?.some(({ id }) => id === scope) && Object.hasOwn(parameters, name)) return parameters[name];
}

function validPlaneParameters(raw, graphs) {
  if (raw === undefined) return true;
  if (!graphs?.length || !record(raw)) return false;
  const entries = Object.entries(raw);
  const counts = new Map();
  const graphIds = new Set(graphs.map(({ id }) => id));
  return (
    entries.length > 0 &&
    entries.length <= parameterLimits.count * (graphs.length + 1) &&
    entries.every(([key, data]) => {
      const [scope, name] = splitParameterKey(key);
      if (scope && !graphIds.has(scope)) return false;
      const count = (counts.get(scope) ?? 0) + 1;
      if (
        count > parameterLimits.count ||
        !parameterSymbol.test(name) ||
        !record(data) ||
        Object.keys(data).length !== (Object.hasOwn(data, 'speed') ? 7 : 6)
      )
        return false;
      counts.set(scope, count);
      const { value, min, max, step, duration, mode, speed } = data;
      return (
        within(min, parameterLimits.value) &&
        within(max, parameterLimits.value) &&
        max > min &&
        within(value, [min, max]) &&
        within(step, parameterLimits.step) &&
        step <= max - min &&
        within(duration, parameterLimits.duration) &&
        (!Object.hasOwn(data, 'speed') || parameterLimits.speeds.includes(speed)) &&
        parameterLimits.modes.includes(mode)
      );
    })
  );
}

function readParameterTracks(raw, plane) {
  if (!record(raw) || !plane.parameters) return null;
  const entries = Object.entries(raw);
  if (!entries.length || entries.length > parameterLimits.count * (graphLimits.count + 1)) return null;
  const tracks = {};
  const parameters = { ...plane.parameters };
  for (const [name, entry] of entries) {
    if (!storedParameter(plane, name) || !record(entry)) return null;
    const { parameter, phase, motion } = entry;
    if (
      !validPlaneParameters({ [name]: parameter }, plane.graphs) ||
      !within(phase, [0, 2]) ||
      !['playing', 'paused', 'held'].includes(motion)
    )
      return null;
    tracks[name] = { parameter, phase, motion };
    parameters[name] = parameter;
  }
  return validPlaneParameters(parameters, plane.graphs) ? tracks : null;
}

function trackValue(track, elapsedMs) {
  if (track.motion === 'held') return track.parameter.value;
  const { duration, mode, min, max, speed = 1 } = track.parameter;
  const position = track.phase + (track.motion === 'playing' ? (Math.max(0, elapsedMs) * speed) / 1000 / duration : 0);
  const phase = mode === 'once' ? Math.min(1, position) : position % (mode === 'alternate' ? 2 : 1);
  return Math.min(max, min + (phase <= 1 ? phase : 2 - phase) * (max - min));
}

function applyParameterTracks(plane, tracks, elapsedMs) {
  const parameters = { ...plane.parameters };
  for (const [name, track] of Object.entries(tracks)) {
    if (storedParameter(plane, name)) parameters[name] = { ...track.parameter, value: trackValue(track, elapsedMs) };
  }
  return { ...plane, parameters };
}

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
    (el.graphLegend === undefined || (el.graphLegend === true && el.graphs?.length > 0)) &&
    (el.graphLegendScale === undefined ||
      (el.graphs?.length > 0 && within(el.graphLegendScale, graphLimits.legendScale))) &&
    validPlaneParameters(el.parameters, el.graphs) &&
    validPlanePointOptions(el.significantPoints, el.graphs) &&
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

module.exports = {
  validCoordinatePlane,
  planeGraphs,
  planeGraphState,
  planePointOptions,
  planeParameters,
  storedParameter,
  readParameterTracks,
  applyParameterTracks,
};
