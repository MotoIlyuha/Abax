import { createRequire } from 'node:module';
import { afterEach, expect, it } from 'vitest';
import { sanitizeElement } from '../../src/file';
import type { BoardPatch } from '../../src/delta';
import { createRoomHub, type RoomSocket } from '../../src/room-host';
import {
  applyTrigTracks,
  createTrigonometricCircle,
  defaultTrigCircleAnimation,
  readTrigTracks,
} from '../../src/trigonometric-circle';
import type { StrokeEl, TrigonometricCircleEl } from '../../src/types';
import { addInvite, anon, call, closeApps, makeApp, proj } from './helpers';

const require = createRequire(import.meta.url);
const desktop = require('../../electron/room.cjs') as { createRoomHub: typeof createRoomHub };
const electronTrig = require('../../electron/trigonometric-circle.cjs') as {
  validTrigonometricCircle: (el: unknown) => boolean;
  readTrigTracks: typeof readTrigTracks;
  applyTrigTracks: typeof applyTrigTracks;
};

const baseCircle: TrigonometricCircleEl = createTrigonometricCircle('trig-1', { x: 40, y: 60, w: 380, h: 380 });
const styledCircle: TrigonometricCircleEl = {
  ...baseCircle,
  locked: true,
  color: '#235ccc',
  width: 2,
  angle: Math.PI / 3,
  settings: { ...baseCircle.settings, showSin: true, showCos: true, showTg: true },
  animation: { ...defaultTrigCircleAnimation(), mode: 'alternate', speed: 2 },
};
const guestStroke: StrokeEl = {
  id: 'guest-stroke',
  type: 'stroke',
  tool: 'pen',
  color: '#1971c2',
  width: 3,
  pts: [
    { x: 0, y: 0, p: 0.5 },
    { x: 0.5, y: 0.5, p: 0.5 },
  ],
  planeId: baseCircle.id,
};

const fullCaps = {
  mathElements: true,
  coordinatePlanes: true,
  coordinatePlaneContent: true,
  coordinatePlaneGraphs: true,
  coordinatePlaneGraphPoints: true,
  coordinatePlaneParameters: true,
  trigonometricCircles: true,
};

const project = proj('trig-proj');
project.pages[0].elements = [baseCircle];
const pageId = project.pages[0].id;
const patch = (ops: BoardPatch['ops']): BoardPatch => ({ t: 'patch', pageId, rev: 1, ops });

afterEach(closeApps);

it('одинаково валидирует формат и треки тригонометрической окружности в TypeScript и Electron', () => {
  expect(sanitizeElement(baseCircle)).toEqual(baseCircle);
  expect(electronTrig.validTrigonometricCircle(baseCircle)).toBe(true);
  expect(sanitizeElement(styledCircle)).toEqual(styledCircle);
  expect(electronTrig.validTrigonometricCircle(styledCircle)).toBe(true);

  for (const malformed of [
    { ...baseCircle, angle: NaN },
    { ...baseCircle, angle: 999999 },
    { ...baseCircle, w: 1 },
    { ...baseCircle, locked: 'yes' },
    { ...baseCircle, settings: { ...baseCircle.settings, unit: 'bad' } },
    { ...baseCircle, settings: { ...baseCircle.settings, showSin: 'true' } },
    { ...baseCircle, settings: { ...baseCircle.settings, sinColor: 'blue' } },
    { ...baseCircle, animation: { ...defaultTrigCircleAnimation(), speed: 99 } },
    { ...baseCircle, animation: { ...defaultTrigCircleAnimation(), duration: 0 } },
    { ...baseCircle, animation: { ...defaultTrigCircleAnimation(), mode: 'bounce' } },
  ]) {
    expect(sanitizeElement(malformed)).toBeNull();
    expect(electronTrig.validTrigonometricCircle(malformed)).toBe(false);
  }

  const rawTracks = {
    angle: {
      angle: Math.PI / 6,
      animation: { ...defaultTrigCircleAnimation(), duration: 4, mode: 'once' as const },
      phase: 0.5,
      motion: 'playing' as const,
    },
  };
  const tsTracks = readTrigTracks(rawTracks)!;
  const cjsTracks = electronTrig.readTrigTracks(rawTracks)!;
  expect(tsTracks).toEqual(cjsTracks);
  expect(applyTrigTracks(baseCircle, tsTracks, 1000)).toEqual(
    electronTrig.applyTrigTracks(baseCircle, cjsTracks, 1000),
  );
});

it('REST API защищает ТО от гостей даже при выключенной protectElements и сохраняет замок геометрии', async () => {
  const app = await makeApp();
  const { id, token } = await anon(app);
  const url = '/api/projects/' + project.id;

  expect((await call(app, 'PUT', url, { project, ...fullCaps }, { token })).status).toBe(200);
  // Устаревший клиент без trigonometricCircles не может перезаписать доску с ТО
  expect((await call(app, 'PUT', url, { project, ...fullCaps, trigonometricCircles: false }, { token })).status).toBe(
    409,
  );

  // Владелец ставит замок на ТО
  expect(
    (await call(app, 'POST', url + '/patch', { ...patch([{ op: 'put', el: styledCircle }]), ...fullCaps }, { token }))
      .body.refused,
  ).toEqual([]);

  // Заблокированная ТО запрещает владельцу менять рамку (x/y/w/h), но разрешает менять угол и настройки
  expect(
    (
      await call(
        app,
        'POST',
        url + '/patch',
        { ...patch([{ op: 'put', el: { ...styledCircle, x: 200 } }]), ...fullCaps },
        { token },
      )
    ).body.refused,
  ).toEqual([styledCircle.id]);

  const ownerUpdated: TrigonometricCircleEl = {
    ...styledCircle,
    angle: Math.PI / 2,
    settings: { ...styledCircle.settings, showCtg: true },
  };
  expect(
    (await call(app, 'POST', url + '/patch', { ...patch([{ op: 'put', el: ownerUpdated }]), ...fullCaps }, { token }))
      .body.refused,
  ).toEqual([]);

  // Гость-редактор не может редактировать или удалять ТО (даже при снятой protectElements)
  const invite = addInvite(app, 'trig-editor', project.id, id, { defaultRole: 'edit' });
  const guest = await anon(app);
  const unlockedByGuest: TrigonometricCircleEl = { ...ownerUpdated, locked: false, angle: 0 };
  for (const op of [
    { op: 'put', el: unlockedByGuest },
    { op: 'put', el: { ...baseCircle, id: 'guest-trig' } },
    { op: 'del', id: baseCircle.id },
  ] as const) {
    const res = await call(
      app,
      'POST',
      url + '/patch?invite=' + invite,
      { ...patch([op, { op: 'put', el: guestStroke }]), ...fullCaps },
      { token: guest.token },
    );
    expect(res.status).toBe(200);
    expect(res.body.refused).toEqual([op.op === 'del' ? op.id : op.el.id]);
  }
  const elements = (await call(app, 'GET', url, undefined, { token })).body.project.pages[0].elements;
  expect(elements[0]).toEqual(ownerUpdated);
  expect(elements.some((el: any) => el.id === guestStroke.id && el.planeId === baseCircle.id)).toBe(true);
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
])('%s: защищает ТО от гостей и разрешает дочерние рисунки внутри ТО', (_name, create) => {
  const hub = create({ code: 'TRIG', openEdit: true, maxGuests: 4 });
  const owner = new Socket();
  hub.attach(owner, { isHost: true, patches: true });
  owner.recv({ t: 'caps', patches: true, ...fullCaps });
  owner.recv({ t: 'project', project });

  const guest = new Socket();
  hub.attach(guest, { patches: true });
  guest.recv({ t: 'caps', patches: true, ...fullCaps });
  expect(guest.last('init')?.project.pages[0].elements).toContainEqual(baseCircle);

  // Гость не может создать новую ТО или поменять существующую (даже разблокированную)
  guest.recv(
    patch([
      { op: 'put', el: { ...baseCircle, angle: 1 } },
      { op: 'put', el: { ...baseCircle, id: 'guest-created-trig' } },
      { op: 'put', el: guestStroke },
    ]),
  );
  expect(guest.last('patch')?.by).toBe(-1);
  expect(guest.last('patch')?.ops).toContainEqual({ op: 'put', el: baseCircle });
  expect(guest.last('patch')?.ops).toContainEqual({ op: 'del', id: 'guest-created-trig' });
  expect(owner.last('patch')?.ops).toMatchObject([{ op: 'put', el: { ...guestStroke, id: guestStroke.id } }]);

  // Гость не может удалить или подменить ТО даже через полный проект или новую страницу
  guest.recv({
    t: 'project',
    project: {
      ...project,
      pages: [
        { ...project.pages[0], elements: [guestStroke] },
        { ...project.pages[1], id: 'guest-new', elements: [{ ...baseCircle, id: 'trig-new' }] },
      ],
    },
  });
  expect(guest.last('project')?.by).toBe(-1);
  expect(owner.last('project')?.project.pages[0].elements[0]).toEqual(baseCircle);
  expect(owner.last('project')?.project.pages).toHaveLength(2);

  // Владелец блокирует ТО и продолжает менять угол/настройки
  owner.recv(patch([{ op: 'put', el: styledCircle }]));
  expect(guest.last('patch')?.ops).toContainEqual({ op: 'put', el: styledCircle });
});

it.each([
  ['TypeScript', createRoomHub],
  ['Electron', desktop.createRoomHub],
])('%s: синхронизирует живую анимацию ТО и фиксирует итоговый угол при отключении автора', (_name, create) => {
  const hub = create({ code: 'TRAN', openEdit: true, maxGuests: 4 });
  const owner = new Socket();
  hub.attach(owner, { isHost: true, patches: true });
  owner.recv({ t: 'caps', patches: true, ...fullCaps });
  owner.recv({ t: 'project', project });

  const guest = new Socket();
  hub.attach(guest, { patches: true });
  guest.recv({ t: 'caps', patches: true, ...fullCaps });

  const start = {
    t: 'plane-playback',
    pageId,
    elId: baseCircle.id,
    active: true,
    tracks: {
      angle: {
        angle: 0,
        animation: {
          ...defaultTrigCircleAnimation(),
          start: 0,
          end: 2 * Math.PI,
          duration: 8,
          speed: 1,
          mode: 'once' as const,
        },
        phase: 0.25,
        motion: 'playing' as const,
      },
    },
  };

  // Гость не может запустить анимацию ТО
  guest.recv(start);
  expect(owner.last('plane-playback')).toBeUndefined();

  // Автор запускает анимацию -> гость получает живой пакет
  owner.recv(start);
  expect(guest.last('plane-playback')).toMatchObject(start);

  // Поздний гость получает init.planePlayback
  const late = new Socket();
  hub.attach(late, { patches: true });
  late.recv({ t: 'caps', patches: true, ...fullCaps });
  expect(late.last('init')?.planePlayback).toMatchObject([{ ...start, ageMs: expect.any(Number) }]);

  // Замер часов
  guest.recv({ t: 'plane-playback-clock', id: 7 });
  expect(guest.last('plane-playback-clock')).toMatchObject({ id: 7, planePlayback: [start] });

  // Пауза на фазе 0.5 (= π) и отключение автора фиксируют итоговый угол без потерь
  const paused = {
    ...start,
    tracks: { angle: { ...start.tracks.angle, angle: Math.PI, phase: 0.5, motion: 'paused' as const } },
  };
  owner.recv(paused);
  expect(guest.last('plane-playback')).toMatchObject(paused);

  owner.disconnect();
  expect(guest.last('plane-playback')).toMatchObject({ active: false });
  const committed = guest.last('patch')?.ops?.[0]?.el as TrigonometricCircleEl;
  expect(committed.angle).toBeCloseTo(Math.PI, 6);
});
