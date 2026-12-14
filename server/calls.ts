import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  CALL_TOKEN_TTL_SEC,
  clampMaxParticipants,
  clampTokenTtlSec,
  isValidCallId,
  isValidJoinToken,
  sanitizeCallDisplayName,
  sanitizeCallTitle,
  type CallConfigResponse,
  type CallCreateResponse,
  type CallFeatureAccess,
  type CallKind,
  type CallParticipantRole,
  type CallRoomInfo,
  type CallTokenResponse,
} from '../shared/calls';
import { requireUser } from './auth';
import type { AppContext } from './context';
import type { CallFeatureAccessRow, CallRoomRow, Db, UserRow } from './db';
import { findActiveInvite } from './invites';
import { createLiveKitService, signLiveKitToken, type LiveKitService } from './livekit';
import { getActiveProject } from './projects';
import { HttpError, type Ctx, type Router } from './router';
import { findByTelegram, getUser } from './users';

const GUEST_IDENTITY_RE = /^g:[0-9a-f]{16}$/;
const TOKEN_MIN_REFRESH_MS = 15_000;
const CALL_MAX_AGE_MS = 90 * 60_000;
const CALL_RECONCILE_MS = 15_000;

export function newCallJoinToken(): string {
  return randomBytes(18).toString('base64url');
}

function safeEqualText(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function resolveCallsDevMode(flag: boolean | undefined, nodeEnv = process.env.NODE_ENV): boolean {
  return flag === true && nodeEnv !== 'production';
}

export function hasMediaConfig(app: AppContext): boolean {
  return Boolean(
    app.opts.livekitUrl && app.opts.livekitInternalUrl && app.opts.livekitApiKey && app.opts.livekitApiSecret,
  );
}

function livekitService(app: AppContext): LiveKitService {
  if (!hasMediaConfig(app)) throw new HttpError(503, 'media-not-configured');
  return createLiveKitService({
    internalUrl: app.opts.livekitInternalUrl!,
    apiKey: app.opts.livekitApiKey!,
    apiSecret: app.opts.livekitApiSecret!,
    fetch: app.fetch,
    now: app.now,
  });
}

function matchesAllowEntry(user: UserRow, entry: string): boolean {
  const raw = entry.trim();
  if (!raw) return false;
  if (raw === user.id) return true;
  if (raw.startsWith('tg:')) return !!user.tg_id && raw.slice(3) === user.tg_id;
  const lower = raw.toLowerCase();
  if (user.email && user.email.toLowerCase() === lower) return true;
  if (user.google_email && user.google_email.toLowerCase() === lower) return true;
  return false;
}

export function hasDbCallAccess(db: Db, userId: string): boolean {
  const row = db.prepare('SELECT user_id FROM call_feature_access WHERE user_id = ?').get(userId) as
    { user_id: string } | undefined;
  return !!row;
}

/** Оценивает доступность звонков для текущего пользователя с учётом Feature Flag и allowlist. */
export function evaluateCallsAccess(app: AppContext, user: UserRow | null): CallFeatureAccess {
  const mediaConfigured = hasMediaConfig(app);
  const devMode = app.opts.callsDevMode;
  if (!app.opts.callsEnabled && !devMode) {
    return { enabled: false, devMode: false, mediaConfigured, canCreate: false, reason: 'calls-disabled' };
  }
  if (!mediaConfigured) {
    return { enabled: false, devMode, mediaConfigured: false, canCreate: false, reason: 'media-not-configured' };
  }
  if (!user) {
    return { enabled: true, devMode, mediaConfigured: true, canCreate: false, reason: 'auth-required' };
  }
  if (devMode) {
    return { enabled: true, devMode: true, mediaConfigured: true, canCreate: true };
  }
  const inEnv = app.opts.callsAllowUsers.some((entry) => matchesAllowEntry(user, entry));
  const inDb = inEnv || hasDbCallAccess(app.db, user.id);
  if (!inDb) {
    return { enabled: true, devMode: false, mediaConfigured: true, canCreate: false, reason: 'calls-not-allowed' };
  }
  return { enabled: true, devMode: false, mediaConfigured: true, canCreate: true };
}

function configResponse(app: AppContext, user: UserRow | null): CallConfigResponse {
  return {
    ...evaluateCallsAccess(app, user),
    projectCalls: !app.opts.preview && (app.opts.callsEnabled || app.opts.callsDevMode),
    maxParticipants: app.opts.callsMaxParticipants,
    tokenTtlSec: app.opts.callsTokenTtlSec,
    maxActivePerHost: app.opts.callsMaxActivePerHost,
  };
}

function callJoinUrl(app: AppContext, callId: string, joinToken: string): string {
  const base = app.opts.publicWebUrl ? app.opts.publicWebUrl.replace(/\/+$/, '') : '';
  return `${base}/labs/calls/#call=${encodeURIComponent(callId)}&join=${encodeURIComponent(joinToken)}`;
}

function roomInfo(row: CallRoomRow, isHost: boolean): CallRoomInfo {
  return {
    id: row.id,
    roomName: row.room_name,
    kind: row.kind === 'project' ? 'project' : 'lab',
    projectId: row.project_id,
    title: row.title,
    status: row.status === 'ended' ? 'ended' : 'active',
    maxParticipants: row.max_participants,
    isHost,
    createdAt: row.created_at,
    endedAt: row.ended_at,
    ...(isHost && row.status === 'active' ? { joinCode: row.join_token } : {}),
  };
}

function getCallRow(db: Db, id: string): CallRoomRow | null {
  return (db.prepare('SELECT * FROM call_rooms WHERE id = ?').get(id) as CallRoomRow | undefined) ?? null;
}

function signGuestResumeToken(secret: string, callId: string, identity: string): string {
  const mac = createHmac('sha256', secret).update(`guest-call:${callId}:${identity}`).digest('base64url');
  return `${identity}.${mac}`;
}

function verifyGuestResumeToken(secret: string, callId: string, token: unknown): string | null {
  if (typeof token !== 'string' || token.length > 128) return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const identity = token.slice(0, dot);
  if (!GUEST_IDENTITY_RE.test(identity)) return null;
  const expected = signGuestResumeToken(secret, callId, identity);
  return safeEqualText(expected, token) ? identity : null;
}

function assertGlobalCallsReady(app: AppContext): void {
  if (!app.opts.callsEnabled && !app.opts.callsDevMode) throw new HttpError(403, 'calls-disabled');
  if (!hasMediaConfig(app)) throw new HttpError(503, 'media-not-configured');
}

function assertCreatorAccess(ctx: Ctx): UserRow {
  const access = evaluateCallsAccess(ctx.app, ctx.user);
  if (!ctx.user) {
    if (!ctx.app.opts.callsEnabled && !ctx.app.opts.callsDevMode) throw new HttpError(403, 'calls-disabled');
    throw new HttpError(401, 'unauthorized');
  }
  if (!access.canCreate) {
    if (access.reason === 'media-not-configured') throw new HttpError(503, 'media-not-configured');
    throw new HttpError(403, access.reason ?? 'calls-not-allowed');
  }
  return ctx.user;
}

function authorizeRoomAccess(
  app: AppContext,
  row: CallRoomRow,
  user: UserRow | null,
  creds: { joinToken?: unknown; invite?: unknown },
): { isHost: boolean; role: CallParticipantRole } {
  const isHost = !!user && user.id === row.host_user_id;
  if (isHost) {
    const access = evaluateCallsAccess(app, user);
    if (!access.canCreate) throw new HttpError(403, access.reason ?? 'calls-not-allowed');
    return { isHost: true, role: 'host' };
  }
  if (isValidJoinToken(creds.joinToken) && safeEqualText(creds.joinToken, row.join_token)) {
    return { isHost: false, role: user ? 'participant' : 'guest' };
  }
  if (row.project_id && typeof creds.invite === 'string' && creds.invite.length > 0) {
    const invite = findActiveInvite(app, creds.invite, row.project_id, user?.id ?? null);
    if (invite) return { isHost: false, role: user ? 'participant' : 'guest' };
  }
  throw new HttpError(403, 'call-access-denied');
}

export function resolveCallUserIdentifier(db: Db, who: string): UserRow | null {
  const trimmed = who.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('tg:')) return findByTelegram(db, trimmed.slice(3));
  const byId = getUser(db, trimmed);
  if (byId) return byId;
  const lower = trimmed.toLowerCase();
  return (
    (db.prepare('SELECT * FROM users WHERE lower(email) = ? OR lower(google_email) = ? LIMIT 1').get(lower, lower) as
      UserRow | undefined) ?? null
  );
}

export function grantCallAccess(db: Db, userId: string, grantedBy: string | null, note: string, nowMs: number): void {
  db.prepare(
    `INSERT INTO call_feature_access (user_id, granted_by, note, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET granted_by = excluded.granted_by, note = excluded.note`,
  ).run(userId, grantedBy, note.slice(0, 200), nowMs);
}

export function revokeCallAccess(db: Db, userId: string): boolean {
  return db.prepare('DELETE FROM call_feature_access WHERE user_id = ?').run(userId).changes > 0;
}

export function listCallAccess(
  db: Db,
): Array<CallFeatureAccessRow & { display_name: string; email: string | null; tg_id: string | null }> {
  return db
    .prepare(
      `SELECT a.user_id, a.granted_by, a.note, a.created_at, u.display_name, u.email, u.tg_id
       FROM call_feature_access a
       JOIN users u ON u.id = a.user_id
       ORDER BY a.created_at DESC`,
    )
    .all() as Array<CallFeatureAccessRow & { display_name: string; email: string | null; tg_id: string | null }>;
}

function markEnded(app: AppContext, row: CallRoomRow): void {
  const now = app.now();
  app.db
    .prepare("UPDATE call_rooms SET status = 'ended', ended_at = ?, updated_at = ? WHERE id = ? AND status != 'ended'")
    .run(now, now, row.id);
}

async function closeMediaRoom(app: AppContext, row: CallRoomRow): Promise<void> {
  await livekitService(app).deleteRoom(row.room_name);
  app.db.prepare('UPDATE call_rooms SET media_closed_at = ? WHERE id = ?').run(app.now(), row.id);
}

function roomAccessExpired(app: AppContext, row: CallRoomRow): boolean {
  const host = getUser(app.db, row.host_user_id);
  return (
    app.now() - row.created_at >= CALL_MAX_AGE_MS ||
    !host ||
    !evaluateCallsAccess(app, host).canCreate ||
    (row.kind === 'project' && (!row.project_id || !getActiveProject(app, row.project_id)))
  );
}

function assertRoomActive(app: AppContext, row: CallRoomRow): void {
  if (row.status === 'creating') throw new HttpError(409, 'call-creating');
  if (row.status !== 'active' || roomAccessExpired(app, row)) {
    markEnded(app, row);
    throw new HttpError(410, 'call-ended');
  }
}

/** Сверяет SQLite с медиасервером и повторяет незавершённое закрытие комнат. */
export function startCallMaintenance(app: AppContext): () => Promise<void> {
  if (!hasMediaConfig(app)) return async () => {};
  // После аварийного перезапуска ни один процесс уже не завершит эти создания.
  app.db.prepare("UPDATE call_rooms SET status = 'ended', ended_at = ? WHERE status = 'creating'").run(app.now());
  let pending: Promise<void> | null = null;
  let stopped = false;
  function reconcile(): void {
    if (pending || stopped) return;
    pending = (async () => {
      const rows = app.db
        .prepare("SELECT * FROM call_rooms WHERE status = 'active' OR (status = 'ended' AND media_closed_at IS NULL)")
        .all() as CallRoomRow[];
      for (const row of rows) {
        if (stopped) return;
        try {
          if (row.status === 'ended' || roomAccessExpired(app, row)) {
            markEnded(app, row);
            await closeMediaRoom(app, row);
          } else if (!(await livekitService(app).listParticipants(row.room_name))) {
            markEnded(app, row);
            app.db.prepare('UPDATE call_rooms SET media_closed_at = ? WHERE id = ?').run(app.now(), row.id);
          }
        } catch {
          app.log('Не удалось сверить состояние звонка с медиасервером');
        }
      }
    })()
      .catch(() => app.log('Не удалось обновить состояние звонков'))
      .finally(() => {
        pending = null;
      });
  }
  app.onAccessChanged(({ projectId }) => {
    const now = app.now();
    app.db
      .prepare(
        "UPDATE call_rooms SET status = 'ended', ended_at = ?, updated_at = ? WHERE project_id = ? AND status IN ('active', 'creating')",
      )
      .run(now, now, projectId);
    reconcile();
  });
  reconcile();
  const timer = setInterval(reconcile, CALL_RECONCILE_MS);
  timer.unref();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await pending;
  };
}

export function registerCallRoutes(router: Router): void {
  router.get('/api/calls/config', (ctx) => ({
    json: configResponse(ctx.app, ctx.user),
  }));

  router.get('/api/calls', (ctx) => {
    const user = assertCreatorAccess(ctx);
    const rows = ctx.app.db
      .prepare(
        "SELECT * FROM call_rooms WHERE host_user_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 20",
      )
      .all(user.id) as CallRoomRow[];
    return {
      json: {
        calls: rows.map((row) => ({
          call: roomInfo(row, true),
          joinUrl: callJoinUrl(ctx.app, row.id, row.join_token),
        })),
      },
    };
  });

  router.post('/api/calls', async (ctx) => {
    const user = assertCreatorAccess(ctx);
    const app = ctx.app;
    if (!app.rateLimit(`call-create:${user.id}:${ctx.ip}`, 10, 10 * 60_000)) {
      throw new HttpError(429, 'rate-limited');
    }
    const rawBody = (await ctx.body()) as Record<string, unknown> | undefined;
    if (rawBody !== undefined && (typeof rawBody !== 'object' || rawBody === null || Array.isArray(rawBody))) {
      throw new HttpError(400, 'bad-request');
    }
    const body = rawBody ?? {};
    let projectId: string | null = null;
    let kind: CallKind = 'lab';
    if (body.projectId !== undefined && body.projectId !== null && body.projectId !== '') {
      if (app.opts.preview) throw new HttpError(403, 'project-calls-disabled');
      if (typeof body.projectId !== 'string') throw new HttpError(400, 'bad-project-id');
      const project = getActiveProject(app, body.projectId);
      if (!project) throw new HttpError(404, 'project-not-found');
      if (project.owner_id !== user.id) throw new HttpError(403, 'project-owner-only');
      projectId = project.id;
      kind = 'project';

      const existing = app.db
        .prepare("SELECT * FROM call_rooms WHERE project_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1")
        .get(projectId) as CallRoomRow | undefined;
      const creating = app.db
        .prepare("SELECT id FROM call_rooms WHERE project_id = ? AND status = 'creating'")
        .get(projectId);
      if (creating) throw new HttpError(409, 'call-creating');
      if (existing) {
        const result: CallCreateResponse = {
          call: roomInfo(existing, true),
          joinUrl: callJoinUrl(app, existing.id, existing.join_token),
        };
        return { json: result };
      }
    }

    const activeCount = (
      app.db
        .prepare("SELECT COUNT(*) AS n FROM call_rooms WHERE host_user_id = ? AND status IN ('creating', 'active')")
        .get(user.id) as { n: number }
    ).n;
    if (activeCount >= app.opts.callsMaxActivePerHost) {
      throw new HttpError(409, 'too-many-active-calls');
    }

    const maxAllowed = clampMaxParticipants(app.opts.callsMaxParticipants);
    const requestedMax = clampMaxParticipants(body.maxParticipants, maxAllowed);
    const maxParticipants = Math.min(maxAllowed, requestedMax);
    const title = sanitizeCallTitle(body.title) || (kind === 'project' ? 'Звонок по доске' : 'Тестовый звонок Abax');
    const id = randomUUID();
    const roomName = `abax-call-${id}`;
    const joinToken = newCallJoinToken();
    const now = app.now();

    const lk = livekitService(app);
    app.db
      .prepare(
        `INSERT INTO call_rooms (id, room_name, kind, project_id, host_user_id, title, join_token, max_participants, status, created_at, updated_at, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'creating', ?, ?, NULL)`,
      )
      .run(id, roomName, kind, projectId, user.id, title, joinToken, maxParticipants, now, now);

    try {
      await lk.createRoom({ name: roomName, maxParticipants, emptyTimeoutSec: 300, departureTimeoutSec: 90 });
      const activated = app.db
        .prepare("UPDATE call_rooms SET status = 'active' WHERE id = ? AND status = 'creating'")
        .run(id);
      if (!activated.changes) throw new HttpError(410, 'call-ended');
    } catch (error) {
      const failed = getCallRow(app.db, id)!;
      markEnded(app, failed);
      app.db.prepare('UPDATE call_rooms SET media_closed_at = NULL WHERE id = ?').run(id);
      // Даже при таймауте запрос создания мог быть принят LiveKit.
      await closeMediaRoom(app, failed).catch(() => {});
      throw error;
    }

    const row = getCallRow(app.db, id)!;
    const result: CallCreateResponse = {
      call: roomInfo(row, true),
      joinUrl: callJoinUrl(app, row.id, row.join_token),
    };
    return { status: 201, json: result };
  });

  function projectCall(ctx: Ctx, key: unknown) {
    const app = ctx.app;
    assertGlobalCallsReady(app);
    if (app.opts.preview) throw new HttpError(403, 'project-calls-disabled');
    const project = getActiveProject(app, ctx.params.id);
    if (!project) throw new HttpError(404, 'project-not-found');
    const isOwner = !!ctx.user && ctx.user.id === project.owner_id;
    if (isOwner) {
      const access = evaluateCallsAccess(app, ctx.user);
      if (!access.canCreate) throw new HttpError(403, access.reason ?? 'calls-not-allowed');
    } else {
      const inviteKey = typeof key === 'string' ? key : null;
      const invite = inviteKey ? findActiveInvite(app, inviteKey, project.id, ctx.user?.id ?? null) : null;
      if (!invite) throw new HttpError(403, 'call-access-denied');
    }
    const row = app.db
      .prepare("SELECT * FROM call_rooms WHERE project_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1")
      .get(project.id) as CallRoomRow | undefined;
    return { row, isOwner };
  }
  router.get('/api/projects/:id/call', (ctx) => {
    const { row, isOwner } = projectCall(ctx, ctx.query.get('invite'));
    return {
      json: {
        call: row ? roomInfo(row, isOwner) : null,
        ...(row && isOwner ? { joinUrl: callJoinUrl(ctx.app, row.id, row.join_token) } : {}),
      },
    };
  });
  // Секрет приглашения не попадает в адрес запроса. Для ЧКУ достаточно публичных полей.
  router.post('/api/projects/:id/call/status', async (ctx) => {
    const key = ((await ctx.body()) as { invite?: unknown } | null)?.invite;
    const { row, isOwner } = projectCall(ctx, key);
    if (!row) return { json: { call: null } };
    const participants = await livekitService(ctx.app)
      .listParticipants(row.room_name)
      .catch(() => undefined);
    const current = projectCall(ctx, key);
    if (current.row?.id !== row.id) return { json: { call: null } };
    return {
      json: {
        call: {
          id: row.id,
          isHost: isOwner && ctx.user?.id === row.host_user_id,
          initiator: getUser(ctx.app.db, row.host_user_id)?.display_name || 'Ведущий',
          count: participants?.length,
        },
      },
    };
  });

  function getCallHandler(ctx: Ctx, creds: { joinToken?: unknown; invite?: unknown }) {
    const app = ctx.app;
    assertGlobalCallsReady(app);
    if (!isValidCallId(ctx.params.id)) throw new HttpError(404, 'call-not-found');
    const row = getCallRow(app.db, ctx.params.id);
    if (!row) throw new HttpError(404, 'call-not-found');
    const auth = authorizeRoomAccess(app, row, ctx.user, creds);
    if (row.status === 'creating') throw new HttpError(409, 'call-creating');
    return { json: { call: roomInfo(row, auth.isHost) } };
  }

  router.get('/api/calls/:id', (ctx) =>
    getCallHandler(
      ctx,
      ctx.app.opts.preview
        ? {}
        : {
            joinToken: ctx.query.get('joinToken'),
            invite: ctx.query.get('invite'),
          },
    ),
  );
  router.post('/api/calls/:id/info', async (ctx) => {
    const body = (await ctx.body()) as { joinToken?: unknown; invite?: unknown } | null;
    return getCallHandler(ctx, body ?? {});
  });

  router.post('/api/calls/:id/token', async (ctx) => {
    const app = ctx.app;
    assertGlobalCallsReady(app);
    if (!isValidCallId(ctx.params.id)) throw new HttpError(404, 'call-not-found');
    const row = getCallRow(app.db, ctx.params.id);
    if (!row) throw new HttpError(404, 'call-not-found');
    const rawBody = (await ctx.body()) as Record<string, unknown> | undefined;
    if (rawBody !== undefined && (typeof rawBody !== 'object' || rawBody === null || Array.isArray(rawBody))) {
      throw new HttpError(400, 'bad-request');
    }
    const body = rawBody ?? {};
    const rateKey = `call-token:${ctx.user ? ctx.user.id : ctx.ip}`;
    if (!app.rateLimit(rateKey, 60, 10 * 60_000)) throw new HttpError(429, 'rate-limited');
    const auth = authorizeRoomAccess(app, row, ctx.user, body);
    assertRoomActive(app, row);

    let identity: string;
    let displayName: string;
    let guestResumeToken: string | undefined;
    if (ctx.user) {
      identity = `u:${ctx.user.id}`;
      displayName = sanitizeCallDisplayName(body.displayName, ctx.user.display_name || 'Участник');
    } else {
      const resumed = verifyGuestResumeToken(app.opts.jwtSecret, row.id, body.guestResumeToken);
      identity = resumed ?? `g:${randomBytes(8).toString('hex')}`;
      guestResumeToken = signGuestResumeToken(app.opts.jwtSecret, row.id, identity);
      displayName = sanitizeCallDisplayName(body.displayName, 'Гость');
    }

    const lk = livekitService(app);
    const participants = await lk.listParticipants(row.room_name);
    const current = getCallRow(app.db, row.id);
    if (!current) throw new HttpError(410, 'call-ended');
    authorizeRoomAccess(app, current, ctx.user, body);
    assertRoomActive(app, current);
    if (!participants) {
      markEnded(app, current);
      app.db.prepare('UPDATE call_rooms SET media_closed_at = ? WHERE id = ?').run(app.now(), row.id);
      throw new HttpError(410, 'call-ended');
    }
    const alreadyInRoom = participants.some((p) => p.identity === identity);
    if (!alreadyInRoom && participants.length >= row.max_participants) {
      throw new HttpError(409, 'call-full');
    }

    const now = app.now();
    const ttlSec = clampTokenTtlSec(app.opts.callsTokenTtlSec, CALL_TOKEN_TTL_SEC);
    const token = signLiveKitToken({
      apiKey: app.opts.livekitApiKey!,
      apiSecret: app.opts.livekitApiSecret!,
      identity,
      name: displayName,
      metadata: JSON.stringify({ role: auth.role }),
      nowMs: now,
      ttlSec,
      video: {
        roomJoin: true,
        room: row.room_name,
        canPublish: true,
        canPublishSources: ['microphone', 'camera'],
        canSubscribe: true,
        canPublishData: false,
      },
    });
    const expiresAt = now + ttlSec * 1000;
    const refreshAfterMs = Math.max(TOKEN_MIN_REFRESH_MS, Math.floor(ttlSec * 1000 * 0.75));
    const response: CallTokenResponse = {
      callId: row.id,
      roomName: row.room_name,
      url: app.opts.livekitUrl!,
      token,
      identity,
      displayName,
      role: auth.role,
      expiresAt,
      refreshAfterMs,
      maxParticipants: row.max_participants,
      ...(guestResumeToken ? { guestResumeToken } : {}),
    };
    return { json: response };
  });

  const endHandler = async (ctx: Ctx) => {
    const app = ctx.app;
    assertGlobalCallsReady(app);
    const user = requireUser(ctx);
    if (!isValidCallId(ctx.params.id)) throw new HttpError(404, 'call-not-found');
    const row = getCallRow(app.db, ctx.params.id);
    if (!row) throw new HttpError(404, 'call-not-found');
    if (row.host_user_id !== user.id) throw new HttpError(403, 'call-host-only');
    if (row.status === 'creating') throw new HttpError(409, 'call-creating');
    markEnded(app, row);
    if (row.media_closed_at === null) await closeMediaRoom(app, row);
    const updated = getCallRow(app.db, row.id)!;
    return { json: { ok: true, call: roomInfo(updated, true) } };
  };

  router.post('/api/calls/:id/end', endHandler);
  router.delete('/api/calls/:id', endHandler);
}
