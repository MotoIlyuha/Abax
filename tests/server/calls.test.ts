import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { grantCallAccess, listCallAccess, resolveCallsDevMode, revokeCallAccess } from '../../server/calls';
import { verifyLiveKitToken } from '../../server/livekit';
import { addInvite, anon, call, closeApps, makeApp, proj, putProject } from './helpers';

afterEach(closeApps);

const LK_KEY = 'lk-test-key';
const LK_SECRET = 'lk-test-secret-with-at-least-32-chars';

interface FakeLiveKitTrack {
  sid: string;
  type?: string | number;
  source?: string | number;
  muted?: boolean;
}

interface FakeLiveKitParticipant {
  identity: string;
  name?: string;
  tracks?: FakeLiveKitTrack[];
}

interface FakeLiveKitRoom {
  maxParticipants: number;
  participants: FakeLiveKitParticipant[];
}

function fakeLiveKitFetch(
  state: {
    rooms?: Map<string, FakeLiveKitRoom>;
    failTwirp?: boolean;
  } = {},
) {
  const rooms: Map<string, FakeLiveKitRoom> = state.rooms ?? new Map();
  const requests: Array<{ method: string; auth: string; body: Record<string, unknown> }> = [];
  const fn: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const auth = String((init?.headers as Record<string, string> | undefined)?.Authorization ?? '');
    if (state.failTwirp) throw new Error('ECONNREFUSED');

    const method = url.split('/').pop() ?? '';
    requests.push({ method, auth, body });

    if (method === 'CreateRoom') {
      const name = String(body.name);
      rooms.set(name, { maxParticipants: Number(body.max_participants ?? 6), participants: [] });
      return new Response(JSON.stringify({ name }), { status: 200 });
    }
    if (method === 'ListParticipants') {
      const room = rooms.get(String(body.room));
      if (!room) return new Response(JSON.stringify({ code: 'not_found', msg: 'room not found' }), { status: 404 });
      return new Response(JSON.stringify({ participants: room.participants }), { status: 200 });
    }
    if (method === 'DeleteRoom') {
      rooms.delete(String(body.room));
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (method === 'RemoveParticipant') {
      const room = rooms.get(String(body.room));
      if (!room) return new Response(JSON.stringify({ code: 'not_found', msg: 'room not found' }), { status: 404 });
      room.participants = room.participants.filter((p) => p.identity !== String(body.identity));
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (method === 'MutePublishedTrack') {
      const room = rooms.get(String(body.room));
      const part = room?.participants.find((p) => p.identity === String(body.identity));
      const track = part?.tracks?.find((t) => t.sid === String(body.track_sid));
      if (!track) return new Response(JSON.stringify({ code: 'not_found', msg: 'track not found' }), { status: 404 });
      track.muted = Boolean(body.muted);
      return new Response(JSON.stringify({ track }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };
  return { fetch: fn, rooms, requests };
}

describe('Серверная инфраструктура звонков и безопасность доступа', () => {
  it('по умолчанию звонки выключены: API и /labs/calls/ закрыты', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'abax-calls-static-'));
    mkdirSync(join(dir, 'labs', 'calls'), { recursive: true });
    writeFileSync(join(dir, 'labs', 'calls', 'index.html'), '<html><body>calls-lab</body></html>');

    const app = await makeApp({ staticDir: dir });
    const host = await anon(app);

    const cfg = await call(app, 'GET', '/api/calls/config', undefined, { token: host.token });
    expect(cfg.status).toBe(200);
    expect(cfg.body).toMatchObject({ enabled: false, canCreate: false, reason: 'calls-disabled' });

    expect((await call(app, 'POST', '/api/calls', {}, { token: host.token })).status).toBe(403);
    expect((await call(app, 'GET', '/api/calls', undefined, { token: host.token })).status).toBe(403);
    expect((await call(app, 'GET', '/labs/calls/')).status).toBe(404);
    rmSync(dir, { recursive: true, force: true });
  });

  it('использует отдельную host-only cookie и пропускает гостя только с действующим приглашением', async () => {
    const lk = fakeLiveKitFetch();
    const app = await makeApp({
      preview: true,
      cookieDomain: '.abaxboard.ru',
      callsEnabled: true,
      livekitUrl: 'wss://calls.abaxboard.ru',
      livekitApiKey: LK_KEY,
      livekitApiSecret: LK_SECRET,
      fetch: lk.fetch,
    });
    const host = await call(app, 'POST', '/api/auth/anon', {
      deviceToken: 'preview-host-device-token-000000000000000000',
    });
    const cookie = host.headers.get('set-cookie')!;
    expect(cookie).toMatch(/^__Host-abax_preview=/);
    expect(cookie).toContain('; Secure');
    expect(cookie).not.toContain('Domain=');
    grantCallAccess(app.db, host.body.user.id, null, '', app.clock.t);
    const token = host.body.token;
    expect(
      (await call(app, 'POST', '/api/calls', {}, { token, headers: { Cookie: 'abax_session=' + token } })).status,
    ).toBe(401);
    expect(
      (
        await call(
          app,
          'POST',
          '/api/calls',
          {},
          {
            headers: { Cookie: cookie.split(';')[0], Origin: 'https://board.abaxboard.ru' },
          },
        )
      ).status,
    ).toBe(403);
    const previewAuth = { headers: { Cookie: cookie.split(';')[0] } };
    for (const [url, body] of [
      ['/api/calls', { projectId: 'test-board' }],
      ['/api/projects/test-board/call/status', {}],
    ] as const) {
      const denied = await call(app, 'POST', url, body, previewAuth);
      expect(denied.status).toBe(403);
      expect(JSON.stringify(denied.body)).toContain('project-calls-disabled');
    }
    const created = await call(app, 'POST', '/api/calls', {}, { headers: { Cookie: cookie.split(';')[0] } });
    expect(created.status).toBe(201);
    expect(new URL(created.body.joinUrl).search).toBe('');
    expect(new URL(created.body.joinUrl).hash).toContain('join=');
    const { id, joinCode } = created.body.call;
    expect((await call(app, 'POST', `/api/calls/${id}/info`, { joinToken: joinCode })).status).toBe(200);
    expect((await call(app, 'POST', `/api/calls/${id}/token`, {})).status).toBe(403);
    revokeCallAccess(app.db, host.body.user.id);
    expect((await call(app, 'POST', `/api/calls/${id}/token`, { joinToken: joinCode })).status).toBe(410);
  });

  it('резервирует лимит при параллельном создании и повторяет закрытие после сбоя', async () => {
    const lk = fakeLiveKitFetch();
    let release!: () => void;
    let entered!: () => void;
    const creating = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    let failDeletion = true;
    const app = await makeApp({
      callsEnabled: true,
      callsMaxActivePerHost: 1,
      livekitUrl: 'ws://127.0.0.1:7880',
      livekitApiKey: LK_KEY,
      livekitApiSecret: LK_SECRET,
      async fetch(input, init) {
        if (String(input).endsWith('/CreateRoom')) {
          entered();
          await wait;
        }
        if (failDeletion && String(input).endsWith('/DeleteRoom')) return new Response('', { status: 503 });
        return lk.fetch(input, init);
      },
    });
    const host = await anon(app);
    grantCallAccess(app.db, host.id, null, '', app.clock.t);
    const first = call(app, 'POST', '/api/calls', {}, { token: host.token });
    await creating;
    try {
      expect((await call(app, 'POST', '/api/calls', {}, { token: host.token })).status).toBe(409);
    } finally {
      release();
    }
    const { body } = await first;
    const { id, roomName, joinCode } = body.call;
    const path = `/api/calls/${id}`;
    expect((await call(app, 'POST', path + '/end', {}, { token: host.token })).status).toBe(503);
    expect((await call(app, 'POST', path + '/token', { joinToken: joinCode })).status).toBe(410);
    expect(lk.rooms.has(roomName)).toBe(true);
    failDeletion = false;
    expect((await call(app, 'POST', path + '/end', {}, { token: host.token })).status).toBe(200);
    expect(lk.rooms.has(roomName)).toBe(false);
  });

  it('освобождает слот после истечения комнаты в LiveKit', async () => {
    const lk = fakeLiveKitFetch();
    const app = await makeApp({
      callsEnabled: true,
      callsMaxActivePerHost: 1,
      livekitUrl: 'ws://127.0.0.1:7880',
      livekitApiKey: LK_KEY,
      livekitApiSecret: LK_SECRET,
      fetch: lk.fetch,
    });
    const host = await anon(app);
    grantCallAccess(app.db, host.id, null, '', app.clock.t);
    const created = await call(app, 'POST', '/api/calls', {}, { token: host.token });
    lk.rooms.delete(created.body.call.roomName);
    const path = `/api/calls/${created.body.call.id}/token`;
    expect((await call(app, 'POST', path, {}, { token: host.token })).status).toBe(410);
    expect((await call(app, 'POST', '/api/calls', {}, { token: host.token })).status).toBe(201);
  });

  it('dev-режим звонков принудительно заблокирован в NODE_ENV=production', () => {
    expect(resolveCallsDevMode(true, 'development')).toBe(true);
    expect(resolveCallsDevMode(true, 'production')).toBe(false);
    expect(resolveCallsDevMode(false, 'development')).toBe(false);
  });

  it('проверяет allowlist аккаунтов, защищает чужие комнаты и допускает гостя по joinToken', async () => {
    const lk = fakeLiveKitFetch();
    const app = await makeApp({
      callsEnabled: true,
      callsDevMode: false,
      livekitUrl: 'ws://127.0.0.1:7880',
      livekitApiKey: LK_KEY,
      livekitApiSecret: LK_SECRET,
      fetch: lk.fetch,
    });

    const host = await anon(app);
    const otherTester = await anon(app);
    const outsider = await anon(app);

    // Пока никто не добавлен в allowlist — создать комнату нельзя
    expect((await call(app, 'POST', '/api/calls', {}, { token: host.token })).status).toBe(403);
    expect((await call(app, 'GET', '/api/calls/config', undefined, { token: outsider.token })).body).toMatchObject({
      enabled: true,
      canCreate: false,
      reason: 'calls-not-allowed',
    });

    // Выдаём доступ host и otherTester через таблицу call_feature_access
    grantCallAccess(app.db, host.id, 'cli', 'пилот 1', app.clock.t);
    grantCallAccess(app.db, otherTester.id, 'cli', 'пилот 2', app.clock.t);
    expect(listCallAccess(app.db).length).toBe(2);

    const created = await call(
      app,
      'POST',
      '/api/calls',
      { title: 'Урок алгебры', maxParticipants: 4 },
      { token: host.token },
    );
    expect(created.status).toBe(201);
    expect(created.body.call.isHost).toBe(true);
    expect(created.body.call.joinCode).toBeTypeOf('string');
    expect(JSON.stringify(created.body)).not.toContain(LK_KEY);
    expect(JSON.stringify(created.body)).not.toContain(LK_SECRET);

    const callId = created.body.call.id;
    const joinCode = created.body.call.joinCode;

    // Другой тестировщик НЕ может подключиться к чужой комнате без joinToken
    expect((await call(app, 'GET', `/api/calls/${callId}`, undefined, { token: otherTester.token })).status).toBe(403);
    expect((await call(app, 'POST', `/api/calls/${callId}/token`, {}, { token: otherTester.token })).status).toBe(403);

    // Хост получает токен; клиентские подмены role/ttl/identity/roomName игнорируются
    const hostTokRes = await call(
      app,
      'POST',
      `/api/calls/${callId}/token`,
      { role: 'admin', ttl: 999999, identity: 'spoofed', roomName: 'other-room', displayName: 'Преподаватель' },
      { token: host.token },
    );
    expect(hostTokRes.status).toBe(200);
    expect(hostTokRes.body.role).toBe('host');
    expect(hostTokRes.body.identity).toBe(`u:${host.id}`);
    const claims = verifyLiveKitToken(LK_SECRET, hostTokRes.body.token, app.clock.t);
    expect(claims).not.toBeNull();
    expect(claims!.sub).toBe(`u:${host.id}`);
    expect(claims!.video).toEqual({
      roomJoin: true,
      room: created.body.call.roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
      canPublishSources: ['microphone', 'camera'],
    });
    expect(claims!.exp - Math.floor(app.clock.t / 1000)).toBe(600);

    // Приглашённый гость БЕЗ аккаунта и НЕ в allowlist может получить токен по joinToken
    const guestInfo = await call(app, 'GET', `/api/calls/${callId}?joinToken=${encodeURIComponent(joinCode)}`);
    expect(guestInfo.status).toBe(200);
    expect(guestInfo.body.call.isHost).toBe(false);
    expect(guestInfo.body.call.joinCode).toBeUndefined();

    const guestTok = await call(app, 'POST', `/api/calls/${callId}/token`, {
      joinToken: joinCode,
      displayName: 'Ученик Иван',
    });
    expect(guestTok.status).toBe(200);
    expect(guestTok.body.role).toBe('guest');
    expect(guestTok.body.identity).toMatch(/^g:[0-9a-f]{16}$/);
    expect(guestTok.body.guestResumeToken).toBeTypeOf('string');

    // Повторное получение токена гостем с guestResumeToken сохраняет ту же identity
    const guestTok2 = await call(app, 'POST', `/api/calls/${callId}/token`, {
      joinToken: joinCode,
      guestResumeToken: guestTok.body.guestResumeToken,
      displayName: 'Ученик Иван',
    });
    expect(guestTok2.status).toBe(200);
    expect(guestTok2.body.identity).toBe(guestTok.body.identity);

    // Отзыв доступа у host запрещает создание новых комнат
    expect(revokeCallAccess(app.db, host.id)).toBe(true);
    expect((await call(app, 'POST', '/api/calls', {}, { token: host.token })).status).toBe(403);
  });

  it('QR звонка открывает только текущую доску редактору без копирования и прекращает действие после завершения', async () => {
    const app = await makeApp({
      callsEnabled: true,
      callsDevMode: true,
      livekitUrl: 'ws://127.0.0.1:7880',
      livekitApiKey: LK_KEY,
      livekitApiSecret: LK_SECRET,
      fetch: fakeLiveKitFetch().fetch,
    });
    const owner = await anon(app);
    const other = await anon(app);
    const projectId = 'phone-board';
    await putProject(app, owner.token, proj(projectId));
    const host = { token: owner.token };
    const created = await call(app, 'POST', '/api/calls', { projectId }, host);
    const callId = created.body.call.id;
    const path = '/api/projects/' + projectId + '/call';
    expect((await call(app, 'POST', path + '/phone', { callId }, { token: other.token })).status).toBe(403);
    expect((await call(app, 'POST', path + '/phone', { callId: 'old' }, host)).status).toBe(403);
    const { token } = (await call(app, 'POST', path + '/phone', { callId }, host)).body;
    expect(token).toMatch(/^[a-zA-Z0-9_-]{24}$/);
    const link = '/api/invites/' + token;
    expect((await call(app, 'GET', link)).body).toMatchObject({
      projectId,
      accessRole: 'editor',
      allowCopy: false,
      isOwner: false,
    });
    expect((await call(app, 'GET', '/api/invites?projectId=' + projectId, undefined, host)).body.invite).toBeNull();
    expect((await call(app, 'POST', path + '/status', { invite: token })).body.call.id).toBe(callId);
    expect((await call(app, 'POST', '/api/calls/' + callId + '/end', {}, host)).status).toBe(200);
    expect((await call(app, 'GET', link)).status).toBe(404);
    expect((await call(app, 'POST', path + '/status', { invite: token })).status).toBe(403);
  });

  it('поддерживает проектные звонки и пускает приглашённого ученика по invite-токену доски', async () => {
    const lk = fakeLiveKitFetch();
    const app = await makeApp({
      callsEnabled: true,
      callsAllowUsers: [],
      livekitUrl: 'ws://127.0.0.1:7880',
      livekitApiKey: LK_KEY,
      livekitApiSecret: LK_SECRET,
      fetch: lk.fetch,
    });

    const teacher = await anon(app);
    const student = await anon(app); // не в программе тестирования
    grantCallAccess(app.db, teacher.id, 'cli', 'преподаватель', app.clock.t);

    const p = proj('board-calls-1');
    expect((await putProject(app, teacher.token, p)).status).toBe(200);
    addInvite(app, 'board-invite-token-24chars', p.id, teacher.id, { defaultRole: 'edit' });

    // Чужой пользователь не может создать звонок для чужой доски
    grantCallAccess(app.db, student.id, 'cli', 'временно', app.clock.t);
    expect((await call(app, 'POST', '/api/calls', { projectId: p.id }, { token: student.token })).status).toBe(403);
    revokeCallAccess(app.db, student.id);

    // Учитель создаёт звонок доски
    const created = await call(app, 'POST', '/api/calls', { projectId: p.id }, { token: teacher.token });
    expect(created.status).toBe(201);
    expect(created.body.call.kind).toBe('project');
    expect(
      (
        await call(
          app,
          'POST',
          `/api/projects/${p.id}/call/phone`,
          { callId: created.body.call.id },
          { token: teacher.token },
        )
      ).status,
    ).toBe(404);

    // Ученик НЕ в allowlist находит звонок через invite и получает токен
    const projCall = await call(app, 'GET', `/api/projects/${p.id}/call?invite=board-invite-token-24chars`, undefined, {
      token: student.token,
    });
    expect(projCall.status).toBe(200);
    expect(projCall.body.call.id).toBe(created.body.call.id);
    expect(projCall.body.call.joinCode).toBeUndefined();

    const statusPath = '/api/projects/' + p.id + '/call/status';
    expect((await call(app, 'POST', statusPath, {}, { token: student.token })).status).toBe(403);
    const status = await call(
      app,
      'POST',
      statusPath,
      { invite: 'board-invite-token-24chars' },
      { token: student.token },
    );
    expect(status.body.call).toEqual({
      id: created.body.call.id,
      isHost: false,
      initiator: expect.any(String),
      count: 0,
    });
    const room = lk.rooms.get(created.body.call.roomName)!;
    room.participants.push({ identity: 'u:private', name: '  Анна  ' }, { identity: 'g:private', name: '<b>Иван</b>' });
    const preview = await call(
      app,
      'POST',
      statusPath,
      { invite: 'board-invite-token-24chars', includeParticipants: true },
      { token: student.token },
    );
    expect(preview.body.call).toEqual({
      id: created.body.call.id,
      isHost: false,
      initiator: expect.any(String),
      count: 2,
      participants: ['Анна', '<b>Иван</b>'],
    });
    expect((await call(app, 'POST', statusPath, { includeParticipants: true }, { token: student.token })).status).toBe(
      403,
    );
    room.participants.length = 0;
    expect((await call(app, 'POST', '/api/calls', { projectId: p.id }, { token: teacher.token })).body.call.id).toBe(
      created.body.call.id,
    );
    const studentTok = await call(
      app,
      'POST',
      `/api/calls/${created.body.call.id}/token`,
      { invite: 'board-invite-token-24chars', displayName: 'Ученик' },
      { token: student.token },
    );
    expect(studentTok.status).toBe(200);
    expect(studentTok.body.role).toBe('participant');
  });

  it('соблюдает лимит участников, лимит комнат, завершение только хостом и 503 при сбое медиасервера', async () => {
    const lk = fakeLiveKitFetch();
    const app = await makeApp({
      callsEnabled: true,
      callsDevMode: true,
      callsMaxParticipants: 2,
      callsMaxActivePerHost: 1,
      livekitUrl: 'ws://127.0.0.1:7880',
      livekitApiKey: LK_KEY,
      livekitApiSecret: LK_SECRET,
      fetch: lk.fetch,
    });

    const host = await anon(app);
    const p2 = await anon(app);
    const p3 = await anon(app);

    const created = await call(app, 'POST', '/api/calls', { maxParticipants: 2 }, { token: host.token });
    expect(created.status).toBe(201);
    const { id, roomName, joinCode } = created.body.call;

    // Лимит активных звонков на одного хоста
    expect((await call(app, 'POST', '/api/calls', {}, { token: host.token })).status).toBe(409);

    // Имитируем двух уже подключённых участников в LiveKit
    lk.rooms.get(roomName)!.participants.push({ identity: `u:${host.id}` }, { identity: `u:${p2.id}` });
    // Уже подключённый участник может обновить токен
    expect(
      (await call(app, 'POST', `/api/calls/${id}/token`, { joinToken: joinCode }, { token: p2.token })).status,
    ).toBe(200);
    // Третий участник получает 409 call-full
    expect(
      (await call(app, 'POST', `/api/calls/${id}/token`, { joinToken: joinCode }, { token: p3.token })).status,
    ).toBe(409);

    // Завершить звонок может только хост
    expect((await call(app, 'POST', `/api/calls/${id}/end`, {}, { token: p2.token })).status).toBe(403);
    expect((await call(app, 'POST', `/api/calls/${id}/end`, {}, { token: host.token })).status).toBe(200);

    // В завершённую комнату токен больше не выдаётся
    expect(
      (await call(app, 'POST', `/api/calls/${id}/token`, { joinToken: joinCode }, { token: p2.token })).status,
    ).toBe(410);

    // Если медиасервер недоступен — 503 без утечки секретов
    lk.rooms.clear();
    const downApp = await makeApp({
      callsEnabled: true,
      callsDevMode: true,
      livekitUrl: 'ws://127.0.0.1:7880',
      livekitApiKey: LK_KEY,
      livekitApiSecret: LK_SECRET,
      fetch: fakeLiveKitFetch({ failTwirp: true }).fetch,
    });
    const u = await anon(downApp);
    const errRes = await call(downApp, 'POST', '/api/calls', {}, { token: u.token });
    expect(errRes.status).toBe(503);
    expect(errRes.body.error).toBe('media-server-unavailable');
    expect(JSON.stringify(errRes.body)).not.toContain(LK_SECRET);
  });

  it('выставляет Permissions-Policy и Referrer-Policy для /labs/calls/ при включённом флаге', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'abax-calls-lab-'));
    mkdirSync(join(dir, 'labs', 'calls'), { recursive: true });
    writeFileSync(
      join(dir, 'labs', 'calls', 'index.html'),
      '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; connect-src \'self\' ws: wss:"></head><body>ok</body></html>',
    );
    const app = await makeApp({
      staticDir: dir,
      callsEnabled: true,
      livekitUrl: 'ws://127.0.0.1:7880',
    });

    const redir = await fetch(app.base + '/labs/calls?call=123', { redirect: 'manual' });
    expect(redir.status).toBe(308);
    expect(redir.headers.get('location')).toBe('/labs/calls/?call=123');

    const page = await fetch(app.base + '/labs/calls/');
    expect(page.status).toBe(200);
    expect(page.headers.get('permissions-policy')).toBe('microphone=(self), camera=(self)');
    expect(page.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await page.text()).toContain('http://127.0.0.1:7880');

    rmSync(dir, { recursive: true, force: true });
  });

  it('управляет ручным допуском, закрытием входа и проверяет права ведущего на сервере', async () => {
    const lk = fakeLiveKitFetch();
    const app = await makeApp({
      callsEnabled: true,
      callsDevMode: true,
      livekitUrl: 'ws://127.0.0.1:7880',
      livekitApiKey: LK_KEY,
      livekitApiSecret: LK_SECRET,
      fetch: lk.fetch,
    });

    const host = await anon(app);
    const connectedUser = await anon(app);
    const waitingUser = await anon(app);
    const rejectedUser = await anon(app);

    const created = await call(app, 'POST', '/api/calls', { title: 'Урок геометрии' }, { token: host.token });
    expect(created.status).toBe(201);
    const { id, roomName, joinCode, admissionMode, entryLocked } = created.body.call;
    expect(admissionMode).toBe('auto');
    expect(entryLocked).toBe(false);

    // Уже подключённый участник входит в автоматическом режиме
    const tok1 = await call(
      app,
      'POST',
      `/api/calls/${id}/token`,
      { joinToken: joinCode, displayName: 'Анна' },
      { token: connectedUser.token },
    );
    expect(tok1.status).toBe(200);
    lk.rooms
      .get(roomName)!
      .participants.push(
        { identity: `u:${host.id}`, name: 'Ведущий' },
        { identity: `u:${connectedUser.id}`, name: 'Анна' },
      );

    // Неведущий и гость не могут менять настройки допуска или принимать решения
    expect((await call(app, 'POST', `/api/calls/${id}/settings`, { admissionMode: 'manual' })).status).toBe(401);
    expect(
      (
        await call(
          app,
          'POST',
          `/api/calls/${id}/settings`,
          { admissionMode: 'manual', joinToken: joinCode },
          { token: connectedUser.token },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          app,
          'POST',
          `/api/calls/${id}/settings`,
          { entryLocked: true, joinToken: joinCode },
          { token: connectedUser.token },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          app,
          'POST',
          `/api/calls/${id}/admission/decision`,
          { identity: `u:${waitingUser.id}`, decision: 'approve' },
          { token: connectedUser.token },
        )
      ).status,
    ).toBe(403);

    // Ведущий включает ручной допуск
    const manualRes = await call(
      app,
      'POST',
      `/api/calls/${id}/settings`,
      { admissionMode: 'manual' },
      { token: host.token },
    );
    expect(manualRes.status).toBe(200);
    expect(manualRes.body.call.admissionMode).toBe('manual');
    expect(manualRes.body.call.entryLocked).toBe(false);

    // Повторное чтение инфо и состояния возвращает сохранённый режим
    const hostInfo = await call(app, 'POST', `/api/calls/${id}/info`, {}, { token: host.token });
    expect(hostInfo.body.call.admissionMode).toBe('manual');

    // Новый участник без допуска НЕ получает токен медиакомнаты
    const deniedTok = await call(
      app,
      'POST',
      `/api/calls/${id}/token`,
      { joinToken: joinCode, displayName: 'Борис' },
      { token: waitingUser.token },
    );
    expect(deniedTok.status).toBe(403);
    expect(deniedTok.body.error).toBe('call-admission-required');
    expect(deniedTok.body.token).toBeUndefined();

    // Двое участников отправляют запрос на вход (один авторизованный, один гость)
    app.clock.t += 100;
    const req1 = await call(
      app,
      'POST',
      `/api/calls/${id}/admission/request`,
      { joinToken: joinCode, displayName: 'Борис' },
      { token: waitingUser.token },
    );
    expect(req1.status).toBe(200);
    expect(req1.body.status).toBe('pending');

    app.clock.t += 100;
    const req2 = await call(app, 'POST', `/api/calls/${id}/admission/request`, {
      joinToken: joinCode,
      displayName: 'Гость Вика',
    });
    expect(req2.status).toBe(200);
    expect(req2.body.status).toBe('pending');
    const guestIdentity = req2.body.identity as string;
    const guestResumeToken = req2.body.guestResumeToken as string;

    // До решения ведущего токен по-прежнему не выдаётся
    expect(
      (
        await call(app, 'POST', `/api/calls/${id}/token`, {
          joinToken: joinCode,
          guestResumeToken,
          displayName: 'Гость Вика',
        })
      ).status,
    ).toBe(403);

    // Обычный участник не видит очередь ожидающих
    const memberState = await call(
      app,
      'POST',
      `/api/calls/${id}/state`,
      { joinToken: joinCode },
      { token: connectedUser.token },
    );
    expect(memberState.status).toBe(200);
    expect(memberState.body.waitingRequests).toBeUndefined();

    // Ведущий видит обоих ожидающих в порядке запроса
    const hostState = await call(app, 'POST', `/api/calls/${id}/state`, {}, { token: host.token });
    expect(hostState.status).toBe(200);
    expect(hostState.body.waitingRequests.map((r: { displayName: string }) => r.displayName)).toEqual([
      'Борис',
      'Гость Вика',
    ]);

    // Неведущий не может принять запрос ожидающего
    expect(
      (
        await call(
          app,
          'POST',
          `/api/calls/${id}/admission/decision`,
          { identity: `u:${waitingUser.id}`, decision: 'approve' },
          { token: connectedUser.token },
        )
      ).status,
    ).toBe(403);

    // Ведущий принимает Бориса и отклоняет гостя
    const approveRes = await call(
      app,
      'POST',
      `/api/calls/${id}/admission/decision`,
      { identity: `u:${waitingUser.id}`, decision: 'approve' },
      { token: host.token },
    );
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.waitingRequests.map((r: { identity: string }) => r.identity)).toEqual([guestIdentity]);

    const rejectRes = await call(
      app,
      'POST',
      `/api/calls/${id}/admission/decision`,
      { identity: guestIdentity, decision: 'reject' },
      { token: host.token },
    );
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.waitingRequests).toEqual([]);

    // Борис теперь получает токен, а отклонённый гость получает 403 call-admission-rejected
    const approvedTok = await call(
      app,
      'POST',
      `/api/calls/${id}/token`,
      { joinToken: joinCode, displayName: 'Борис' },
      { token: waitingUser.token },
    );
    expect(approvedTok.status).toBe(200);
    lk.rooms.get(roomName)!.participants.push({ identity: `u:${waitingUser.id}`, name: 'Борис' });

    const rejectedState = await call(app, 'POST', `/api/calls/${id}/state`, {
      joinToken: joinCode,
      guestResumeToken,
    });
    expect(rejectedState.body.admissionStatus).toBe('rejected');

    const rejectedTok = await call(app, 'POST', `/api/calls/${id}/token`, {
      joinToken: joinCode,
      guestResumeToken,
    });
    expect(rejectedTok.status).toBe(403);
    expect(rejectedTok.body.error).toBe('call-admission-rejected');

    // Ведущий закрывает вход для новых участников
    const lockRes = await call(app, 'POST', `/api/calls/${id}/settings`, { entryLocked: true }, { token: host.token });
    expect(lockRes.status).toBe(200);
    expect(lockRes.body.call.entryLocked).toBe(true);

    // Уже подключённый участник и ведущий по-прежнему могут обновить токен и остаются в звонке
    expect(
      (await call(app, 'POST', `/api/calls/${id}/token`, { joinToken: joinCode }, { token: connectedUser.token }))
        .status,
    ).toBe(200);
    expect((await call(app, 'POST', `/api/calls/${id}/token`, {}, { token: host.token })).status).toBe(200);

    // Новый участник не может войти или запросить допуск при закрытом входе
    const lockedTok = await call(
      app,
      'POST',
      `/api/calls/${id}/token`,
      { joinToken: joinCode },
      { token: rejectedUser.token },
    );
    expect(lockedTok.status).toBe(403);
    expect(lockedTok.body.error).toBe('call-entry-locked');
    expect(
      (
        await call(
          app,
          'POST',
          `/api/calls/${id}/admission/request`,
          { joinToken: joinCode },
          { token: rejectedUser.token },
        )
      ).status,
    ).toBe(403);

    // Ведущий снова открывает вход и включает автоматический режим — новый участник подключается
    const unlockRes = await call(
      app,
      'POST',
      `/api/calls/${id}/settings`,
      { entryLocked: false, admissionMode: 'auto' },
      { token: host.token },
    );
    expect(unlockRes.status).toBe(200);
    expect(unlockRes.body.call.entryLocked).toBe(false);
    expect(unlockRes.body.call.admissionMode).toBe('auto');
    expect(
      (await call(app, 'POST', `/api/calls/${id}/token`, { joinToken: joinCode }, { token: rejectedUser.token }))
        .status,
    ).toBe(200);
  });

  it('синхронизирует поднятые руки по времени и сбрасывает их при выходе участника и завершении звонка', async () => {
    const lk = fakeLiveKitFetch();
    const app = await makeApp({
      callsEnabled: true,
      callsDevMode: true,
      livekitUrl: 'ws://127.0.0.1:7880',
      livekitApiKey: LK_KEY,
      livekitApiSecret: LK_SECRET,
      fetch: lk.fetch,
    });

    const host = await anon(app);
    const student1 = await anon(app);
    const outsider = await anon(app);

    const created = await call(app, 'POST', '/api/calls', {}, { token: host.token });
    const { id, roomName, joinCode } = created.body.call;

    const guestTok = await call(app, 'POST', `/api/calls/${id}/token`, {
      joinToken: joinCode,
      displayName: 'Иван',
    });
    const guestId = guestTok.body.identity as string;
    const guestResume = guestTok.body.guestResumeToken as string;

    // Неподключённый участник не может поднять руку
    const notInRoom = await call(
      app,
      'POST',
      `/api/calls/${id}/hand`,
      { raised: true, joinToken: joinCode },
      { token: outsider.token },
    );
    expect(notInRoom.status).toBe(403);
    expect(notInRoom.body.error).toBe('call-participant-required');

    lk.rooms
      .get(roomName)!
      .participants.push(
        { identity: `u:${host.id}`, name: 'Преподаватель' },
        { identity: `u:${student1.id}`, name: 'Мария' },
        { identity: guestId, name: 'Иван' },
      );

    // Поднимают руки в порядке: Мария (t+1000) -> Иван (t+2000) -> Преподаватель (t+3000)
    app.clock.t += 1000;
    const h1 = await call(
      app,
      'POST',
      `/api/calls/${id}/hand`,
      { raised: true, joinToken: joinCode, displayName: 'Мария' },
      { token: student1.token },
    );
    expect(h1.status).toBe(200);
    const mariaRaisedAt = h1.body.raisedHands[0].raisedAt;

    app.clock.t += 1000;
    const h2 = await call(app, 'POST', `/api/calls/${id}/hand`, {
      raised: true,
      joinToken: joinCode,
      guestResumeToken: guestResume,
      displayName: 'Иван',
    });
    expect(h2.status).toBe(200);

    app.clock.t += 1000;
    const h3 = await call(app, 'POST', `/api/calls/${id}/hand`, { raised: true }, { token: host.token });
    expect(h3.status).toBe(200);

    // Повторное raised: true не меняет время и позицию в очереди
    app.clock.t += 1000;
    const repeat = await call(
      app,
      'POST',
      `/api/calls/${id}/hand`,
      { raised: true, joinToken: joinCode },
      { token: student1.token },
    );
    expect(repeat.body.raisedHands.map((h: { displayName: string }) => h.displayName)).toEqual([
      'Мария',
      'Иван',
      'Преподаватель',
    ]);
    expect(repeat.body.raisedHands[0].raisedAt).toBe(mariaRaisedAt);

    // Обычный участник тоже видит упорядоченный список поднятых рук
    const guestState = await call(app, 'POST', `/api/calls/${id}/state`, {
      joinToken: joinCode,
      guestResumeToken: guestResume,
    });
    expect(guestState.body.raisedHands.map((h: { identity: string }) => h.identity)).toEqual([
      `u:${student1.id}`,
      guestId,
      `u:${host.id}`,
    ]);

    const lowerMaria = { raised: false, targetIdentity: `u:${student1.id}`, raisedAt: mariaRaisedAt };
    const handUrl = `/api/calls/${id}/hand`;
    const asHost = { token: host.token };
    expect(
      (await call(app, 'POST', handUrl, { ...lowerMaria, joinToken: joinCode, guestResumeToken: guestResume })).status,
    ).toBe(403);
    expect((await call(app, 'POST', handUrl, { ...lowerMaria, raised: true }, asHost)).status).toBe(400);
    const moderated = await call(app, 'POST', handUrl, lowerMaria, asHost);
    expect(moderated.body.raisedHands.map((h: { identity: string }) => h.identity)).toEqual([guestId, `u:${host.id}`]);
    app.clock.t += 1000;
    await call(app, 'POST', handUrl, { raised: true, joinToken: joinCode }, { token: student1.token });
    const stale = await call(app, 'POST', handUrl, lowerMaria, asHost);
    expect(stale.body.raisedHands).toHaveLength(3);

    // Участник опускает свою руку
    const lowered = await call(app, 'POST', `/api/calls/${id}/hand`, {
      raised: false,
      joinToken: joinCode,
      guestResumeToken: guestResume,
    });
    expect(lowered.body.raisedHands.map((h: { identity: string }) => h.identity)).toEqual([
      `u:${host.id}`,
      `u:${student1.id}`,
    ]);

    // При явном выходе участника его поднятая рука сбрасывается
    expect(
      (await call(app, 'POST', `/api/calls/${id}/leave`, { joinToken: joinCode }, { token: student1.token })).status,
    ).toBe(200);
    const afterLeave = await call(app, 'POST', `/api/calls/${id}/state`, {}, { token: host.token });
    expect(afterLeave.body.raisedHands.map((h: { identity: string }) => h.identity)).toEqual([`u:${host.id}`]);

    // При обрыве участника из LiveKit без /leave его поднятая рука также сбрасывается при сверке
    app.clock.t += 1000;
    await call(app, 'POST', `/api/calls/${id}/hand`, {
      raised: true,
      joinToken: joinCode,
      guestResumeToken: guestResume,
    });
    lk.rooms.get(roomName)!.participants = lk.rooms
      .get(roomName)!
      .participants.filter((p: { identity: string }) => p.identity !== guestId);
    const afterDisconnect = await call(app, 'POST', `/api/calls/${id}/state`, {}, { token: host.token });
    expect(afterDisconnect.body.raisedHands.map((h: { identity: string }) => h.identity)).toEqual([`u:${host.id}`]);

    // При завершении звонка все поднятые руки очищаются в БД
    expect((await call(app, 'POST', `/api/calls/${id}/end`, {}, { token: host.token })).status).toBe(200);
    const remainingHands = app.db.prepare('SELECT COUNT(*) AS n FROM call_raised_hands WHERE call_id = ?').get(id) as {
      n: number;
    };
    expect(remainingHands.n).toBe(0);
  });

  it('ведущий может выключать чужой микрофон и удалять участника из звонка; обычному участнику запрещено', async () => {
    const lk = fakeLiveKitFetch();
    const app = await makeApp({
      callsEnabled: true,
      callsDevMode: true,
      livekitUrl: 'ws://127.0.0.1:7880',
      livekitApiKey: LK_KEY,
      livekitApiSecret: LK_SECRET,
      fetch: lk.fetch,
    });

    const host = await anon(app);
    const student = await anon(app);
    const created = await call(app, 'POST', '/api/calls', { title: 'Модерация' }, { token: host.token });
    expect(created.status).toBe(201);
    const id = created.body.call.id;
    const roomName = created.body.call.roomName;
    const joinCode = created.body.call.joinCode;

    // Включаем ручной допуск и одобряем ученика
    expect(
      (await call(app, 'POST', `/api/calls/${id}/settings`, { admissionMode: 'manual' }, { token: host.token })).status,
    ).toBe(200);
    const adm = await call(
      app,
      'POST',
      `/api/calls/${id}/admission/request`,
      { joinToken: joinCode, displayName: 'Мария' },
      { token: student.token },
    );
    expect(adm.status).toBe(200);
    expect(
      (
        await call(
          app,
          'POST',
          `/api/calls/${id}/admission/decision`,
          { identity: `u:${student.id}`, decision: 'approve' },
          { token: host.token },
        )
      ).status,
    ).toBe(200);

    lk.rooms.get(roomName)!.participants = [
      {
        identity: `u:${host.id}`,
        name: 'Анна',
        tracks: [{ sid: 'TR_host_mic', source: 'MICROPHONE', type: 'AUDIO', muted: false }],
      },
      {
        identity: `u:${student.id}`,
        name: 'Мария',
        tracks: [
          { sid: 'TR_mic_1', source: 'MICROPHONE', type: 'AUDIO', muted: false },
          { sid: 'TR_cam_1', source: 'CAMERA', type: 'VIDEO', muted: false },
        ],
      },
    ];

    // Поднимаем руку ученика, чтобы проверить очистку при удалении
    expect(
      (
        await call(
          app,
          'POST',
          `/api/calls/${id}/hand`,
          { raised: true, joinToken: joinCode },
          { token: student.token },
        )
      ).status,
    ).toBe(200);

    // Обычный участник не может заглушить или удалить ведущего
    expect(
      (await call(app, 'POST', `/api/calls/${id}/mute`, { identity: `u:${host.id}` }, { token: student.token })).status,
    ).toBe(403);
    expect(
      (await call(app, 'POST', `/api/calls/${id}/kick`, { identity: `u:${host.id}` }, { token: student.token })).status,
    ).toBe(403);

    // Ведущий не может модерировать сам себя и несуществующего участника
    expect(
      (await call(app, 'POST', `/api/calls/${id}/mute`, { identity: `u:${host.id}` }, { token: host.token })).status,
    ).toBe(400);
    expect(
      (await call(app, 'POST', `/api/calls/${id}/kick`, { identity: `u:${host.id}` }, { token: host.token })).status,
    ).toBe(400);
    expect(
      (await call(app, 'POST', `/api/calls/${id}/mute`, { identity: 'u:missing' }, { token: host.token })).status,
    ).toBe(404);

    // Ведущий выключает микрофон ученика: глушится только аудиодорожка микрофона, камера не трогается
    const muted = await call(
      app,
      'POST',
      `/api/calls/${id}/mute`,
      { identity: `u:${student.id}` },
      { token: host.token },
    );
    expect(muted.status).toBe(200);
    expect(muted.body).toEqual({ ok: true, mutedTracks: 1 });
    const muteCalls = lk.requests.filter((r) => r.method === 'MutePublishedTrack');
    expect(muteCalls).toHaveLength(1);
    expect(muteCalls[0].body).toEqual({
      room: roomName,
      identity: `u:${student.id}`,
      track_sid: 'TR_mic_1',
      muted: true,
    });

    // Повторный mute уже выключенного микрофона идемпотентен (0 новых вызовов)
    const mutedAgain = await call(
      app,
      'POST',
      `/api/calls/${id}/mute`,
      { identity: `u:${student.id}` },
      { token: host.token },
    );
    expect(mutedAgain.status).toBe(200);
    expect(mutedAgain.body).toEqual({ ok: true, mutedTracks: 0 });

    // Ведущий удаляет ученика из звонка: LiveKit RemoveParticipant + очистка поднятой руки и старого допуска
    const kicked = await call(
      app,
      'POST',
      `/api/calls/${id}/kick`,
      { identity: `u:${student.id}` },
      { token: host.token },
    );
    expect(kicked.status).toBe(200);
    expect(kicked.body.raisedHands).toEqual([]);
    expect(lk.requests.some((r) => r.method === 'RemoveParticipant' && r.body.identity === `u:${student.id}`)).toBe(
      true,
    );

    // После удаления при ручном допуске ученик не может получить токен без повторного одобрения
    const retryToken = await call(
      app,
      'POST',
      `/api/calls/${id}/token`,
      { joinToken: joinCode, displayName: 'Мария' },
      { token: student.token },
    );
    expect(retryToken.status).toBe(403);
    expect(retryToken.body.error).toBe('call-admission-required');
  });

  it('ведущий может запрещать и разрешать поднятие руки отдельным участникам', async () => {
    const lk = fakeLiveKitFetch();
    const app = await makeApp({
      callsEnabled: true,
      callsDevMode: true,
      livekitUrl: 'ws://127.0.0.1:7880',
      livekitApiKey: LK_KEY,
      livekitApiSecret: LK_SECRET,
      fetch: lk.fetch,
    });

    const host = await anon(app);
    const student = await anon(app);
    const created = await call(app, 'POST', '/api/calls', { title: 'Ограничение руки' }, { token: host.token });
    expect(created.status).toBe(201);
    const id = created.body.call.id;
    const roomName = created.body.call.roomName;
    const joinCode = created.body.call.joinCode;
    const studentId = `u:${student.id}`;

    lk.rooms.get(roomName)!.participants = [
      { identity: `u:${host.id}`, name: 'Анна' },
      { identity: studentId, name: 'Мария' },
    ];

    // Участник поднимает руку
    expect(
      (
        await call(
          app,
          'POST',
          `/api/calls/${id}/hand`,
          { raised: true, joinToken: joinCode },
          { token: student.token },
        )
      ).status,
    ).toBe(200);

    // Обычный участник не может менять запрет, ведущий не может запретить сам себе
    expect(
      (
        await call(
          app,
          'POST',
          `/api/calls/${id}/hand-block`,
          { identity: `u:${host.id}`, blocked: true },
          { token: student.token },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          app,
          'POST',
          `/api/calls/${id}/hand-block`,
          { identity: `u:${host.id}`, blocked: true },
          { token: host.token },
        )
      ).status,
    ).toBe(400);

    // Ведущий запрещает ученику поднимать руку: текущая рука сразу опускается
    const blocked = await call(
      app,
      'POST',
      `/api/calls/${id}/hand-block`,
      { identity: studentId, blocked: true },
      { token: host.token },
    );
    expect(blocked.status).toBe(200);
    expect(blocked.body.raisedHands).toEqual([]);
    expect(blocked.body.handBlockedIdentities).toEqual([studentId]);

    // Ученик видит handBlocked: true, но не получает список остальных ограниченных; повторный запрос руки отклонён 403
    const studentState = await call(
      app,
      'POST',
      `/api/calls/${id}/state`,
      { joinToken: joinCode },
      { token: student.token },
    );
    expect(studentState.status).toBe(200);
    expect(studentState.body.handBlocked).toBe(true);
    expect(studentState.body.handBlockedIdentities).toBeUndefined();

    const blockedAttempt = await call(
      app,
      'POST',
      `/api/calls/${id}/hand`,
      { raised: true, joinToken: joinCode },
      { token: student.token },
    );
    expect(blockedAttempt.status).toBe(403);
    expect(blockedAttempt.body.error).toBe('call-hand-blocked');

    // Ведущий снимает запрет: ученик снова может поднять руку
    const unblocked = await call(
      app,
      'POST',
      `/api/calls/${id}/hand-block`,
      { identity: studentId, blocked: false },
      { token: host.token },
    );
    expect(unblocked.status).toBe(200);
    expect(unblocked.body.handBlockedIdentities).toEqual([]);

    const raisedAgain = await call(
      app,
      'POST',
      `/api/calls/${id}/hand`,
      { raised: true, joinToken: joinCode },
      { token: student.token },
    );
    expect(raisedAgain.status).toBe(200);
    expect(raisedAgain.body.handBlocked).toBe(false);
    expect(raisedAgain.body.raisedHands.map((h: { identity: string }) => h.identity)).toEqual([studentId]);
  });
});
