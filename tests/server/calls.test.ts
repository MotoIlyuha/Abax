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

function fakeLiveKitFetch(
  state: {
    rooms?: Map<string, { maxParticipants: number; participants: Array<{ identity: string; name?: string }> }>;
    failTwirp?: boolean;
  } = {},
) {
  const rooms = state.rooms ?? new Map();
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
});
