import { randomBytes, randomInt } from 'node:crypto';
import { mergeRequester, proveByDevice } from './account-merge';
import {
  deviceName,
  requireUser,
  revokeSession,
  sessionId,
  sessionReply,
  sessionTokenOf,
  sessionUser,
  verifySession,
} from './auth';
import { HttpError, type Ctx, type Router } from './router';
import { getUser, isAnonymousUser, mergeUsers } from './users';

interface Pairing {
  key: string;
  proof: string;
  number: string;
  check: string;
  device: string;
  requester: string;
  expires: number;
  approved?: { user: string; session: string };
  denied?: boolean;
  merge?: { key: string; id: string; name: string };
  inspected?: string;
}

function current(ctx: Ctx) {
  requireUser(ctx);
  const token = sessionTokenOf(ctx.req, ctx.app.opts.preview);
  if (!token || !sessionUser(ctx.app, token) || token.length > 4096) throw new HttpError(401, 'unauthorized');
  return sessionId(token);
}
function owner(ctx: Ctx) {
  const user = requireUser(ctx);
  if (isAnonymousUser(user)) throw new HttpError(403, 'login-required');
  return user;
}
function jsonOnly(ctx: Ctx) {
  if (!/^application\/json\b/i.test(ctx.req.headers['content-type'] ?? '')) throw new HttpError(415, 'json-required');
}

export function registerDevices(router: Router) {
  router.get('/api/devices/status', (ctx) => {
    const user = owner(ctx);
    const token = sessionTokenOf(ctx.req, ctx.app.opts.preview);
    const original = token && verifySession(ctx.app.opts.jwtSecret, token, ctx.app.now())?.sub;
    return {
      json: { userId: user.id, transferred: !!original && original !== user.id },
      headers: { 'Cache-Control': 'no-store' },
    };
  });
  router.get('/api/devices', (ctx) => {
    const user = owner(ctx);
    const id = current(ctx);
    const devices = ctx.app.db
      .prepare(
        'SELECT id, device, method, started, seen FROM device_sessions WHERE user_id=? AND revoked=0 AND expires>? ORDER BY seen DESC',
      )
      .all(user.id, ctx.app.now());
    return { json: { current: id, devices }, headers: { 'Cache-Control': 'no-store' } };
  });
  router.post(
    '/api/devices/revoke',
    async (ctx) => {
      jsonOnly(ctx);
      const body = (await ctx.body()) as { id?: unknown; others?: unknown };
      const user = owner(ctx),
        id = current(ctx);
      const { db } = ctx.app;
      if (body?.others === true) {
        db.transaction(() => {
          db.prepare('UPDATE users SET block_legacy_sessions=1, device_token_hash=NULL WHERE id=?').run(user.id);
          const rows = db
            .prepare('SELECT id FROM device_sessions WHERE user_id=? AND id<>? AND revoked=0')
            .all(user.id, id) as { id: string }[];
          for (const row of rows) revokeSession(ctx.app, user, row.id);
        }).immediate();
      } else {
        if (typeof body?.id !== 'string' || body.id === id) throw new HttpError(400, 'bad-device');
        revokeSession(ctx.app, user, body.id);
      }
      return { json: { ok: true } };
    },
    { maxBody: 1024 },
  );

  // Секрет выдаётся только запрашивающему браузеру и не попадает в QR-код.
  const pending = new Map<string, Pairing>();
  function sweep(now: number) {
    for (const [key, p] of pending) if (p.expires <= now) pending.delete(key);
  }
  router.post('/api/auth/qr/start', async (ctx) => {
    jsonOnly(ctx);
    const body = (await ctx.body()) as { merge?: unknown };
    const merge = typeof body?.merge === 'string' ? { key: body.merge, ...mergeRequester(ctx, body.merge) } : undefined;
    if (!merge && !isAnonymousUser(requireUser(ctx))) throw new HttpError(409, 'already-signed-in');
    const requester = current(ctx);
    const now = ctx.app.now();
    sweep(now);
    if (pending.size >= 4096 || !ctx.app.rateLimit('qr:' + ctx.ip, 30, 600000))
      throw new HttpError(429, 'rate-limited');
    for (const [key, p] of pending) if (p.requester === requester) pending.delete(key);
    let number: string;
    do {
      number = String(randomInt(10000000, 100000000));
    } while ([...pending.values()].some((p) => p.number === number));
    const key = randomBytes(24).toString('base64url'),
      proof = randomBytes(32).toString('base64url'),
      check = String(randomInt(1000, 10000));
    pending.set(key, {
      merge,
      key,
      proof,
      number,
      check,
      device: deviceName(ctx.req),
      requester,
      expires: now + 120000,
    });
    return { json: { key, proof, number, check, ttl: 120 }, headers: { 'Cache-Control': 'no-store' } };
  });
  router.post(
    '/api/auth/qr/:action',
    async (ctx) => {
      jsonOnly(ctx);
      const body = (await ctx.body()) as { key?: unknown; proof?: unknown; check?: unknown };
      const id = current(ctx),
        action = ctx.params.action,
        now = ctx.app.now();
      sweep(now);
      const key = body?.key;
      if (typeof key !== 'string') throw new HttpError(400, 'bad-code');
      if (action === 'inspect' && !ctx.app.rateLimit('qr-check:' + ctx.ip, 20, 600000))
        throw new HttpError(429, 'rate-limited');
      const p =
        action === 'inspect' && /^\d{8}$/.test(key)
          ? [...pending.values()].find((x) => x.number === key)
          : pending.get(key);
      if (!p) throw new HttpError(410, 'expired');
      if (action === 'poll' || action === 'cancel') {
        if (p.requester !== id || p.proof !== body.proof) throw new HttpError(403, 'bad-proof');
        if (action === 'cancel') {
          pending.delete(key);
          return { json: { cancelled: true } };
        }
        if (p.denied) {
          pending.delete(key);
          return { json: { denied: true } };
        }
        if (!p.approved) return { json: { pending: true } };
        pending.delete(key);
        const { user, session } = p.approved;
        const target = getUser(ctx.app.db, user),
          guest = requireUser(ctx);
        if (
          !target ||
          (!p.merge && !isAnonymousUser(guest)) ||
          !ctx.app.db
            .prepare('SELECT 1 FROM device_sessions WHERE id=? AND user_id=? AND revoked=0 AND expires>?')
            .get(session, user, now)
        )
          throw new HttpError(410, 'expired');
        if (p.merge) return proveByDevice(ctx, p.merge.key, target, session);
        // Обычный вход переносит только гостевые доски этого браузера.
        return ctx.app.db
          .transaction(() => {
            mergeUsers(ctx.app.db, guest.id, user, now);
            ctx.app.db.prepare('UPDATE users SET device_token_hash=NULL WHERE id=?').run(user);
            return sessionReply(ctx, target, 'QR-код');
          })
          .immediate();
      }
      const user = owner(ctx);
      if (p.denied || p.approved) throw new HttpError(410, 'expired');
      if (p.merge && p.merge.id === user.id) throw new HttpError(409, 'merge-same');
      if (action === 'inspect') {
        if (p.merge) p.inspected = id;
        return { json: { key: p.key, device: p.device, check: p.check, mergeName: p.merge?.name } };
      }
      if (p.merge && p.inspected !== id) throw new HttpError(403, 'bad-proof');
      if (action === 'approve-merge' && p.merge && body.check === p.check) {
        p.approved = { user: user.id, session: id };
        return { json: { ok: true } };
      }
      if (action === 'reject') p.denied = true;
      else if (action === 'approve' && !p.merge && body.check === p.check) p.approved = { user: user.id, session: id };
      else throw new HttpError(400, 'bad-code');
      return { json: { ok: true } };
    },
    { maxBody: 1024 },
  );
}
