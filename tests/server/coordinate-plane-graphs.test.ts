import { createRequire } from 'node:module';
import { afterEach, expect, it } from 'vitest';
import { createCoordinatePlane } from '../../src/coordinate-plane';
import { sanitizeElement } from '../../src/file';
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
const caps = { coordinatePlanes: true, coordinatePlaneContent: true, coordinatePlaneGraphs: true };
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
  const invite = addInvite(app, 'graph-room-editor', project.id, id, { defaultRole: 'edit' });
  const guest = await anon(app);
  const get = () => call(app, 'GET', url, undefined, { token });
  for (const op of [
    { op: 'put', el: plane },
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
  expect((await get()).body.project.pages[0].elements).toMatchObject([edited, ink]);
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
  owner.recv(patch([{ op: 'put', el: edited }]));
  expect(guest.last('patch')?.ops).toEqual([{ op: 'put', el: edited }]);
  guest.recv(
    patch([
      { op: 'put', el: plane },
      { op: 'put', el: ink },
    ]),
  );
  expect(guest.last('patch')?.ops).toContainEqual({ op: 'put', el: edited });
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
  expect(guest.last('project')?.project.pages[0].elements).toMatchObject([edited, ink]);
  expect(owner.last('project')?.project.pages[0].elements).toMatchObject([edited, ink]);
  expect(owner.last('project')?.project.pages).toHaveLength(pages.length);
  owner.recv(patch([{ op: 'put', el: fromFormula }]));
  expect(guest.last('patch')?.ops).toEqual([{ op: 'put', el: fromFormula }]);
});
