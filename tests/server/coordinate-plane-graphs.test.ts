import { createRequire } from 'node:module';
import { afterEach, expect, it } from 'vitest';
import { createCoordinatePlane } from '../../src/coordinate-plane';
import { sanitizeElement } from '../../src/file';
import { DEFAULT_PARAMETER, graphParameterKey } from '../../src/coordinate-plane-parameters';
import { createRoomHub, type RoomSocket } from '../../src/room-host';
import type { BoardPatch } from '../../src/delta';
import type { CoordinatePlaneEl, CoordinatePlaneGraph, StrokeEl } from '../../src/types';
import { addInvite, anon, call, closeApps, makeApp, proj } from './helpers';

const require = createRequire(import.meta.url);
const desktop = require('../../electron/room.cjs') as { createRoomHub: typeof createRoomHub };
const { validCoordinatePlane } = require('../../electron/coordinate-plane.cjs');
const graph: CoordinatePlaneGraph = {
  id: 'g-1',
  latex: ' y=1/x ',
  color: '#235ccc',
  width: 2,
  style: 'solid',
  visible: true,
};
const plain = createCoordinatePlane('plane', { x: 0, y: 0, w: 360, h: 280 });
const plane: CoordinatePlaneEl = { ...plain, locked: true, graphs: [graph] };
const edited = { ...plane, graphs: [{ ...graph, latex: 'y=x^2', style: 'dashed' as const }] };
const withPoints: CoordinatePlaneEl = {
  ...edited,
  significantPoints: { graphs: { [graph.id]: { roots: true, extrema: true } }, intersections: true, coordinates: true },
};
const fromFormula = { ...plain, id: 'from-formula', graphs: [{ ...graph, latex: 'y=x+1' }] };
const ink: StrokeEl = {
  id: 'ink',
  type: 'stroke',
  tool: 'pen',
  color: '#111111',
  width: 2,
  pts: [
    { x: 1, y: 2, p: 0.5 },
    { x: 2, y: 3, p: 0.5 },
  ],
  planeId: plane.id,
};
const caps = {
  coordinatePlanes: true,
  coordinatePlaneContent: true,
  coordinatePlaneGraphs: true,
  coordinatePlaneGraphPoints: true,
};
const project = proj('graphs');
project.pages[0].elements = [plane];
const pageId = project.pages[0].id;
const patch = (ops: BoardPatch['ops']): BoardPatch => ({ t: 'patch', pageId, rev: 1, ops });
afterEach(closeApps);

it('сохраняет неизменённый LaTeX и одинаково проверяет формат в TypeScript и Electron', () => {
  expect(sanitizeElement(plane)).toEqual(plane);
  expect(sanitizeElement(plain)).toEqual(plain);
  for (const graphs of [
    undefined,
    [],
    [graph],
    [graph, graph],
    [{ ...graph, path: [0, 1] }],
    [{ ...graph, latex: ' '.repeat(2) }],
    [{ ...graph, color: 'red' }],
    [{ ...graph, width: 80 }],
    [{ ...graph, style: 'thin' }],
    [{ ...graph, visible: 1 }],
  ]) {
    const el = { ...plain, graphs };
    expect(validCoordinatePlane(el)).toBe(Boolean(sanitizeElement(el)));
  }
});

it('проверяет только настройки значимых точек и совпадает с Electron', () => {
  expect(sanitizeElement(withPoints)).toEqual(withPoints);
  expect(validCoordinatePlane(withPoints)).toBe(true);
  for (const significantPoints of [
    {},
    { roots: true },
    { coordinates: false },
    { graphs: {} },
    { graphs: { missing: { roots: true } } },
    { graphs: { [graph.id]: {} } },
    { graphs: { [graph.id]: { roots: true, samples: [{ x: 1, y: 2 }] } } },
  ]) {
    const malformed = { ...withPoints, significantPoints };
    expect(sanitizeElement(malformed)).toBeNull();
    expect(validCoordinatePlane(malformed)).toBe(false);
  }
  expect(sanitizeElement({ ...plain, significantPoints: { coordinates: true } })).toBeNull();
});

it('проверяет состояние легенды одинаково в TypeScript и Electron', () => {
  const withLegend = { ...plane, graphLegend: true };
  expect(sanitizeElement(withLegend)).toEqual(withLegend);
  expect(validCoordinatePlane(withLegend)).toBe(true);
  const resized = { ...withLegend, graphLegendScale: 1.5 };
  expect(sanitizeElement(resized)).toEqual(resized);
  expect(validCoordinatePlane(resized)).toBe(true);
  for (const malformed of [
    { ...plain, graphLegend: true },
    { ...withLegend, graphLegend: 'true' },
    { ...plain, graphLegendScale: 1.5 },
    { ...withLegend, graphLegendScale: 0 },
    { ...withLegend, graphLegendScale: 10 },
  ]) {
    expect(sanitizeElement(malformed)).toBeNull();
    expect(validCoordinatePlane(malformed)).toBe(false);
  }
});

it('REST защищает графики, разрешая правку владельцу и штрих редактору', async () => {
  const app = await makeApp();
  const { id, token } = await anon(app);
  const url = '/api/projects/' + project.id;
  expect((await call(app, 'PUT', url, { project, ...caps }, { token })).status).toBe(200);
  expect(
    (await call(app, 'PUT', url, { project, coordinatePlanes: true, coordinatePlaneContent: true }, { token })).status,
  ).toBe(409);
  expect(
    (await call(app, 'POST', url + '/patch', { ...patch([{ op: 'put', el: edited }]), ...caps }, { token })).body
      .refused,
  ).toEqual([]);
  expect(
    (await call(app, 'POST', url + '/patch', { ...patch([{ op: 'put', el: withPoints }]), ...caps }, { token })).body
      .refused,
  ).toEqual([]);
  const oldCaps = { ...caps, coordinatePlaneGraphPoints: false };
  expect(
    (await call(app, 'POST', url + '/patch', { ...patch([{ op: 'put', el: edited }]), ...oldCaps }, { token })).body
      .refused,
  ).toEqual([plane.id]);
  expect((await call(app, 'PUT', url, { project, ...oldCaps }, { token })).status).toBe(409);
  const invite = addInvite(app, 'graph-room-editor', project.id, id, { defaultRole: 'edit' });
  const guest = await anon(app);
  const get = () => call(app, 'GET', url, undefined, { token });
  for (const op of [
    { op: 'put', el: plane },
    { op: 'put', el: edited },
    { op: 'put', el: { ...withPoints, significantPoints: { coordinates: true } } },
    { op: 'del', id: plane.id },
    { op: 'put', el: { ...plane, id: 'new' } },
  ] as const) {
    const response = await call(
      app,
      'POST',
      url + '/patch?invite=' + invite,
      { ...patch([op, { op: 'put', el: ink }]), ...caps },
      { token: guest.token },
    );
    expect(response.status).toBe(200);
    expect(response.body.refused).toEqual([op.op === 'del' ? op.id : op.el.id]);
  }
  expect((await get()).body.project.pages[0].elements).toMatchObject([withPoints, ink]);
  expect((await call(app, 'PUT', url, { project, ...caps }, { token: guest.token })).status).toBe(409);
  expect(
    (await call(app, 'POST', url + '/patch', { ...patch([{ op: 'put', el: fromFormula }]), ...caps }, { token })).body
      .refused,
  ).toEqual([]);
  expect((await get()).body.project.pages[0].elements).toContainEqual(fromFormula);
});

class Socket implements RoomSocket {
  readyState = 1;
  sent: Record<string, any>[] = [];
  handlers = new Map<string, ((value: string) => void)[]>();
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
  }
  disconnect() {
    this.close();
    for (const handler of this.handlers.get('close') ?? []) handler('');
  }
  on(event: string, handler: (value: string) => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
  }
  recv(value: unknown) {
    for (const handler of this.handlers.get('message') ?? []) handler(JSON.stringify(value));
  }
  last(type: string) {
    return this.sent.findLast((m) => m.t === type);
  }
}

it.each([
  ['TypeScript', createRoomHub],
  ['Electron', desktop.createRoomHub],
])('%s: полные снимки и патчи соблюдают права и сохраняют дочерние штрихи', (_name, create) => {
  const hub = create({ code: 'GPHS', openEdit: true });
  const owner = new Socket();
  hub.attach(owner, { isHost: true, patches: true });
  owner.recv({ t: 'caps', patches: true, ...caps });
  owner.recv({ t: 'project', project });
  const guest = new Socket();
  hub.attach(guest, { patches: true });
  guest.recv({ t: 'caps', patches: true, ...caps });
  expect(guest.last('init')?.project.pages[0].elements).toContainEqual(plane);
  const withLegend = { ...plane, graphLegend: true as const, graphLegendScale: 1.5 };
  owner.recv(patch([{ op: 'put', el: withLegend }]));
  expect(guest.last('patch')?.ops).toEqual([{ op: 'put', el: withLegend }]);
  guest.recv(patch([{ op: 'put', el: { ...withLegend, graphLegendScale: 2 } }]));
  expect(guest.last('patch')?.by).toBe(-1);
  expect(guest.last('patch')?.ops).toContainEqual({ op: 'put', el: withLegend });
  owner.recv(patch([{ op: 'put', el: edited }]));
  expect(guest.last('patch')?.ops).toEqual([{ op: 'put', el: edited }]);
  owner.recv(patch([{ op: 'put', el: withPoints }]));
  expect(guest.last('patch')?.ops).toEqual([{ op: 'put', el: withPoints }]);
  guest.recv(patch([{ op: 'put', el: edited }]));
  expect(guest.last('patch')?.by).toBe(-1);
  expect(guest.last('patch')?.ops).toContainEqual({ op: 'put', el: withPoints });
  owner.recv({ t: 'caps', patches: true, ...caps, coordinatePlaneGraphPoints: false });
  owner.recv(patch([{ op: 'put', el: edited }]));
  expect(owner.last('patch')?.by).toBe(-1);
  expect(owner.last('patch')?.ops).toContainEqual({ op: 'put', el: withPoints });
  owner.recv({ t: 'caps', patches: true, ...caps });
  guest.recv(
    patch([
      { op: 'put', el: plane },
      { op: 'put', el: ink },
    ]),
  );
  expect(guest.last('patch')?.ops).toContainEqual({ op: 'put', el: withPoints });
  expect(owner.last('patch')?.ops).toMatchObject([{ op: 'put', el: ink }]);
  const pages = [{ ...project.pages[0], elements: [ink] }, project.pages[1]];
  guest.recv(patch([{ op: 'put', el: fromFormula }]));
  expect(guest.last('patch')?.by).toBe(-1);
  guest.recv({
    t: 'project',
    project: {
      ...project,
      pages: [
        { ...pages[0], elements: [ink, fromFormula] },
        pages[1],
        { ...pages[1], id: 'guest-new-page', elements: [fromFormula] },
      ],
    },
  });
  expect(guest.last('project')?.by).toBe(-1);
  expect(guest.last('project')?.project.pages[0].elements).toMatchObject([withPoints, ink]);
  expect(owner.last('project')?.project.pages[0].elements).toMatchObject([withPoints, ink]);
  expect(owner.last('project')?.project.pages).toHaveLength(pages.length);
  owner.recv(patch([{ op: 'put', el: fromFormula }]));
  expect(guest.last('patch')?.ops).toEqual([{ op: 'put', el: fromFormula }]);
});

const parameterCaps = { ...caps, coordinatePlaneParameters: true };
const parameterKey = graphParameterKey(graph.id, 'a');
const parametric: CoordinatePlaneEl = {
  ...plane,
  graphs: [{ ...graph, latex: 'y=a*x' }],
  parameters: { [parameterKey]: { ...DEFAULT_PARAMETER } },
};
const parametricProject = {
  ...project,
  pages: [{ ...project.pages[0], elements: [parametric] }, ...project.pages.slice(1)],
};

it('проверяет формат переменных и защищает данные в REST', async () => {
  expect(sanitizeElement(parametric)).toEqual(parametric);
  expect(validCoordinatePlane(parametric)).toBe(true);
  const legacy = { ...parametric, parameters: { a: DEFAULT_PARAMETER } };
  expect(sanitizeElement(legacy)).toEqual(legacy);
  expect(validCoordinatePlane(legacy)).toBe(true);
  const faster = { ...parametric, parameters: { [parameterKey]: { ...DEFAULT_PARAMETER, speed: 3 } } };
  expect(sanitizeElement(faster)).toEqual(faster);
  expect(validCoordinatePlane(faster)).toBe(true);
  for (const parameters of [
    { 'missing:a': DEFAULT_PARAMETER },
    { [graphParameterKey(graph.id, 'x')]: DEFAULT_PARAMETER },
    { x: DEFAULT_PARAMETER },
    { a: { ...DEFAULT_PARAMETER, min: 5 } },
    { a: { ...DEFAULT_PARAMETER, step: 0 } },
    { a: { ...DEFAULT_PARAMETER, value: Infinity } },
    { a: { ...DEFAULT_PARAMETER, duration: 0 } },
    { a: { ...DEFAULT_PARAMETER, speed: 4 } },
    { a: { ...DEFAULT_PARAMETER, phase: 1 } },
  ]) {
    const invalid = { ...parametric, parameters };
    expect(sanitizeElement(invalid)).toBeNull();
    expect(validCoordinatePlane(invalid)).toBe(false);
  }
  const app = await makeApp();
  const { id, token } = await anon(app);
  const url = '/api/projects/' + project.id;
  expect((await call(app, 'PUT', url, { project: parametricProject, ...parameterCaps }, { token })).status).toBe(200);
  expect((await call(app, 'PUT', url, { project, ...caps }, { token })).status).toBe(409);
  const next = { ...parametric, parameters: { [parameterKey]: { ...DEFAULT_PARAMETER, value: 3 } } };
  const update = patch([{ op: 'put', el: next }]);
  expect((await call(app, 'POST', url + '/patch', { ...update, ...caps }, { token })).body.refused).toEqual([plane.id]);
  const invite = addInvite(app, 'parameter-room-editor', project.id, id, { defaultRole: 'edit' });
  const guest = await anon(app);
  const sent = await call(app, 'POST', url + '/patch?invite=' + invite, { ...update, ...parameterCaps }, guest);
  expect(sent.body.refused).toEqual([plane.id]);
  expect((await call(app, 'POST', url + '/patch', { ...update, ...parameterCaps }, { token })).body.refused).toEqual(
    [],
  );
  expect((await call(app, 'GET', url, undefined, { token })).body.project.pages[0].elements).toEqual([next]);
});

it.each([
  ['TypeScript', createRoomHub],
  ['Electron', desktop.createRoomHub],
])('%s: синхронизирует фазу, защищает сеанс и сохраняет остановку при отключении автора', (_name, create) => {
  const hub = create({ code: 'PARA', openEdit: true, maxGuests: 4 });
  const owner = new Socket();
  hub.attach(owner, { isHost: true, patches: true });
  owner.recv({ t: 'caps', patches: true, ...parameterCaps });
  owner.recv({ t: 'project', project: parametricProject });
  const guest = new Socket();
  hub.attach(guest, { patches: true });
  guest.recv({ t: 'caps', patches: true, ...parameterCaps });
  const start = {
    t: 'plane-playback',
    pageId,
    elId: plane.id,
    active: true,
    tracks: { [parameterKey]: { parameter: DEFAULT_PARAMETER, phase: 0.6, motion: 'playing' } },
  };
  guest.recv(start);
  expect(owner.last('plane-playback')).toBeUndefined();
  expect(guest.last('plane-playback')).toBeUndefined();
  owner.recv(start);
  expect(guest.last('plane-playback')).toMatchObject(start);
  expect(guest.last('patch')).toBeUndefined();
  guest.recv({ t: 'plane-playback-clock', id: 12 });
  expect(guest.last('plane-playback-clock')).toMatchObject({ id: 12, planePlayback: [start] });
  const late = new Socket();
  hub.attach(late, { patches: true });
  late.recv({ t: 'caps', patches: true, ...parameterCaps });
  expect(late.last('init')?.planePlayback).toMatchObject([{ ...start, ageMs: expect.any(Number) }]);
  const paused = {
    ...start,
    tracks: { [parameterKey]: { ...start.tracks[parameterKey], phase: 0.75, motion: 'paused' } },
  };
  owner.recv(paused);
  expect(late.last('plane-playback')).toMatchObject(paused);
  guest.recv({ ...start, tracks: { [parameterKey]: { ...start.tracks[parameterKey], phase: 1.6 } } });
  expect(late.last('plane-playback')).toMatchObject(paused);
  owner.disconnect();
  expect(late.last('plane-playback')).toMatchObject({ active: false });
  expect(late.last('patch')?.ops).toMatchObject([
    { op: 'put', el: { parameters: { [parameterKey]: { value: 2.5 } } } },
  ]);
  const reopened = new Socket();
  hub.attach(reopened, { patches: true });
  expect(reopened.last('init')?.planePlayback).toEqual([]);
  expect(reopened.last('init')?.project.pages[0].elements).toMatchObject([
    { parameters: { [parameterKey]: { value: 2.5 } } },
  ]);
});
