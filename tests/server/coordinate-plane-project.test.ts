import { createRequire } from 'node:module';
import { afterEach, expect, it } from 'vitest';
import { createCoordinatePlane } from '../../src/coordinate-plane';
import { guardElementPut, guardPatch } from '../../src/element-guard';
import { sanitizeElement } from '../../src/file';
import type { BoardPatch } from '../../src/delta';
import { anon, call, closeApps, makeApp, proj, putProject } from './helpers';

const require = createRequire(import.meta.url);
const { validCoordinatePlane } = require('../../electron/coordinate-plane.cjs');
const electronGuard = require('../../electron/room-guard.cjs');
const plane = createCoordinatePlane('plane', { x: 10, y: 20, w: 360, h: 280 });
const newer = { ...plane, settings: { ...plane.settings, originX: 75, scaleX: 20, scaleY: 20, showGrid: false } };

afterEach(closeApps);

it('синхронизирует КП в облаке и сохраняет её при записи старой версией', async () => {
  const app = await makeApp();
  const { token } = await anon(app);
  const project = proj('plane-board');
  const page = project.pages[0];
  page.elements.push(plane);
  expect((await putProject(app, token, project)).status).toBe(200);
  const old = await putProject(app, token, proj(project.id), 1);
  expect(old.status).toBe(409);
  expect(old.body.error).toBe('coordinate-plane-client-outdated');
  const response = await call(
    app,
    'POST',
    `/api/projects/${project.id}/patch`,
    {
      t: 'patch',
      pageId: page.id,
      rev: 1,
      ops: [{ op: 'put', el: newer }],
    },
    { token },
  );
  expect(response.status).toBe(200);
  expect(response.body.refused).toEqual([]);
  const saved = await call(app, 'GET', `/api/projects/${project.id}`, undefined, { token });
  expect(saved.body.project.pages[0].elements).toContainEqual(newer);
});

it('проверяет одинаковые математические параметры на сервере и в Electron', () => {
  for (const planeData of [
    plane,
    newer,
    { ...plane, locked: true },
    { ...plane, locked: 1 },
    { ...plane, w: 1 },
    { ...plane, x: Infinity },
    { ...plane, settings: { ...plane.settings, scaleX: 0.0001, scaleY: 0.0001 } },
    { ...plane, settings: { ...plane.settings, scaleX: 0 } },
    { ...plane, settings: { ...plane.settings, gridColor: '#bad' } },
    { ...plane, settings: { ...plane.settings, showAxes: 0 } },
    { ...plane, settings: { ...plane.settings, labelStep: null } },
  ])
    expect(validCoordinatePlane(planeData)).toBe(Boolean(sanitizeElement(planeData)));
});

it('применяет существующую защиту чужих элементов и блокировку в обоих хабах', () => {
  const locked = { ...plane, locked: true, by: 'c:1' };
  const owner = { privileged: true, principal: 'c:1', protect: true };
  const guest = { privileged: false, principal: 'c:2', protect: true };
  const editor = { ...guest, protect: false };
  const page = { ...proj('plane-room').pages[0], elements: [locked] };
  const patch: BoardPatch = { t: 'patch', pageId: page.id, rev: 1, ops: [{ op: 'del', id: plane.id }] };
  for (const guards of [{ guardElementPut, guardPatch }, electronGuard]) {
    expect(guards.guardElementPut(plane, newer, owner)).toEqual(newer);
    expect(guards.guardElementPut(plane, newer, guest)).toBeNull();
    expect(guards.guardElementPut(plane, newer, editor)).toEqual(newer);
    expect(guards.guardElementPut(locked, { ...newer, locked: true }, owner)).toBeNull();
    expect(guards.guardElementPut(locked, plane, owner)).toMatchObject({ by: 'c:1' });
    expect(guards.guardPatch(page, patch, owner).refused.ids).toEqual([plane.id]);
  }
});
