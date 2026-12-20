import { randomBytes } from 'node:crypto';
import type { AppContext } from './context';
import type { UserRow } from './db';
import { HttpError, type Ctx, type Router } from './router';
import { requireUser, sessionReply, sessionTokenOf } from './auth';
import { createUser, getUser, effectivePlan, limitsFor, isAnonymousUser, sha256Hex } from './users';

interface Attempt {
  owner: string;
  session: string;
  expires: number;
  first?: string;
  other?: string;
  second?: string;
  preview?: string;
  approver?: string;
}
const attempts = new WeakMap<AppContext, Map<string, Attempt>>();
function records(app: AppContext) {
  let map = attempts.get(app);
  if (!map) attempts.set(app, (map = new Map()));
  for (const [id, a] of map) if (a.expires <= app.now()) map.delete(id);
  return map;
}
function session(ctx: Ctx) {
  const user = requireUser(ctx);
  if (isAnonymousUser(user)) throw new HttpError(403, 'account-required');
  return sha256Hex(sessionTokenOf(ctx.req, ctx.app.opts.preview) ?? '');
}
function attempt(ctx: Ctx, id: unknown) {
  const a = typeof id === 'string' ? records(ctx.app).get(id) : undefined;
  if (!a || a.session !== session(ctx) || a.owner !== ctx.user?.id) throw new HttpError(409, 'merge-expired');
  return a;
}
function fingerprint(u: UserRow) {
  return JSON.stringify([u.id, u.email, u.tg_id, u.google_sub]);
}
export function mergeMode(ctx: Ctx, key: unknown) {
  const a = attempt(ctx, key);
  if (a.second) throw new HttpError(409, 'merge-expired');
  return 'merge:' + key + ':' + (a.first ? 'second' : 'first');
}
export function prove(ctx: Ctx, mode: string, user: UserRow | null) {
  const key = mode.split(':')[1];
  const a = attempt(ctx, key);
  if (mode !== mergeMode(ctx, key)) throw new HttpError(409, 'merge-expired');
  if (!user || isAnonymousUser(user)) throw new HttpError(404, 'merge-missing');
  if (!a.first) {
    if (user.id !== a.owner) throw new HttpError(409, 'merge-wrong');
    a.first = fingerprint(user);
  } else {
    if (user.id === a.owner) throw new HttpError(409, 'merge-same');
    a.other = user.id;
    a.second = fingerprint(user);
  }
  return { json: { verified: true } };
}
export function mergeRequester(ctx: Ctx, key: string) {
  const a = attempt(ctx, key);
  if (!a.first || a.second || fingerprint(requireUser(ctx)) !== a.first) throw new HttpError(409, 'merge-expired');
  return { id: a.owner, name: requireUser(ctx).display_name };
}

export function proveByDevice(ctx: Ctx, key: string, user: UserRow, sessionId: string) {
  mergeRequester(ctx, key);
  const result = prove(ctx, mergeMode(ctx, key), user);
  attempt(ctx, key).approver = sessionId;
  return result;
}

function inspect(app: AppContext, a: Attempt) {
  const x = getUser(app.db, a.owner),
    y = a.other && getUser(app.db, a.other);
  if (!x || !y || fingerprint(x) !== a.first || fingerprint(y) !== a.second) throw new HttpError(409, 'merge-expired');
  if (
    a.approver &&
    !app.db
      .prepare('SELECT 1 FROM device_sessions WHERE id=? AND user_id=? AND revoked=0 AND expires>?')
      .get(a.approver, y.id, app.now())
  )
    throw new HttpError(409, 'merge-expired');
  const db = app.db;
  const ids = [x.id, y.id];
  const has = (sql: string) => !!db.prepare(sql).get(...ids);
  const plan = (u: UserRow) => effectivePlan(u, app.now());
  const paid = plan(x) !== 'free' ? x : y;
  const summary = (u: UserRow) => {
    const stats = db
      .prepare(
        "SELECT count(*) projects,coalesce(sum(json_array_length(data_json,'$.pages')),0) pages FROM projects WHERE owner_id=? AND is_deleted=0",
      )
      .get(u.id) as { projects: number; pages: number };
    return {
      ...stats,
      name: u.display_name,
      avatar: u.avatar,
      plan: plan(u),
      methods: [u.email, u.tg_id && 'Telegram', u.google_sub && 'Google'].filter(Boolean),
    };
  };
  let conflict = '';
  if ([x, y].some((u) => app.opts.adminAccounts.has(u.id) || app.opts.callsAllowUsers.includes(u.id)))
    conflict = 'Для аккаунта с особыми правами обратитесь в поддержку.';
  else if ((x.email && y.email) || (x.google_sub && y.google_sub) || (x.tg_id && y.tg_id))
    conflict = 'У обоих аккаунтов есть разные логины одного сервиса. Сохранить оба сейчас нельзя.';
  else if (plan(x) !== 'free' && plan(y) !== 'free')
    conflict = 'У обоих аккаунтов активны подписки. Для сохранения оплаченного срока обратитесь в поддержку.';
  else if (has("SELECT 1 FROM payments WHERE user_id IN (?,?) AND status='pending'"))
    conflict = 'Дождитесь завершения оплаты.';
  else if (
    has("SELECT 1 FROM call_rooms WHERE host_user_id IN (?,?) AND status='active'") ||
    ids.some((id) => app.inRoom(id))
  )
    conflict = 'Завершите звонки и выйдите из совместных комнат на обоих устройствах.';
  else if (has('SELECT 1 FROM member_page_rights WHERE user_id IN (?,?) GROUP BY project_id HAVING count(*)>1'))
    conflict = 'У профилей отдельные права на одну доску. Сначала согласуйте доступ с её владельцем.';
  else if (has('SELECT 1 FROM promo_redemptions WHERE user_id IN (?,?) GROUP BY code HAVING count(*)>1'))
    conflict = 'Один промокод использован в двух профилях. Обратитесь в поддержку.';
  else if (
    has('SELECT 1 FROM tutor_students WHERE tutor_id IN (?,?) GROUP BY 1 HAVING count(DISTINCT tutor_id)>1') ||
    has('SELECT 1 FROM tutor_operations WHERE tutor_id IN (?,?) GROUP BY id HAVING count(*)>1')
  )
    conflict = 'Данные двух кабинетов Tutor требуют отдельной сверки.';
  const profiles = [summary(x), summary(y)];
  const limit = limitsFor(plan(paid)).maxProjects;
  if (!conflict && app.opts.enforceLimits && limit !== null && profiles[0].projects + profiles[1].projects > limit)
    conflict = 'После объединения будет превышен лимит проектов. Освободите место или выберите подходящий тариф.';
  const view = { profiles, plan: plan(paid), conflict, keepDevice: !!a.approver };
  return { x, y, paid, view, stamp: sha256Hex(JSON.stringify([view, x, y])) };
}

// Новый идентификатор исключает доступ по остальным прежним сессиям и ключам устройств.
function combine(app: AppContext, data: ReturnType<typeof inspect>, choice: number, approver?: string) {
  const { x, y, paid } = data;
  const db = app.db,
    now = app.now();
  const keep = choice === 0 ? x : y;
  const ids = [x.id, y.id];
  const result = createUser(db, now);
  const target = result.id;
  const projects = db
    .prepare('SELECT id,owner_id FROM projects WHERE owner_id IN (?,?) OR instr(data_json,?) OR instr(data_json,?)')
    .all(...ids, ...ids.map((id) => 'u:' + id)) as { id: string; owner_id: string }[];
  for (const row of projects) {
    if (!ids.includes(row.owner_id) && app.liveProject(row.id)) throw new HttpError(409, 'merge-room');
    const stored = db.prepare('SELECT data_json FROM projects WHERE id=?').get(row.id) as { data_json: string };
    const project = JSON.parse(stored.data_json);
    let changed = false;
    for (const page of project.pages ?? [])
      for (const element of page.elements ?? []) {
        if (element.by === 'u:' + x.id || element.by === 'u:' + y.id) {
          element.by = 'u:' + target;
          changed = true;
        }
      }
    if (changed)
      db.prepare('UPDATE projects SET data_json=?,rev=rev+1,updated_at=? WHERE id=?').run(
        JSON.stringify(project),
        now,
        row.id,
      );
  }
  for (const [table, column] of [
    ['projects', 'owner_id'],
    ['project_revisions', 'author_id'],
    ['invites', 'created_by'],
    ['assets', 'uploaded_by'],
    ['project_email_invites', 'host_user_id'],
    ['public_aliases', 'owner_id'],
    ['member_page_rights', 'user_id'],
    ['payments', 'user_id'],
    ['promo_redemptions', 'user_id'],
    ['call_rooms', 'host_user_id'],
    ...['tutor_students', 'tutor_lessons', 'tutor_payments', 'tutor_operations'].map((t) => [t, 'tutor_id']),
  ])
    db.prepare('UPDATE ' + table + ' SET ' + column + '=? WHERE ' + column + ' IN (?,?)').run(target, ...ids);
  db.prepare('UPDATE OR IGNORE call_feature_access SET user_id=? WHERE user_id IN (?,?)').run(target, ...ids);
  db.prepare('DELETE FROM auth_flows WHERE user_id IN (?,?) OR result_user_id IN (?,?)').run(...ids, ...ids);
  // До каскадного удаления переносим только сеанс, разрешивший объединение.
  if (approver) {
    const moved = db
      .prepare('UPDATE device_sessions SET user_id=? WHERE id=? AND user_id=? AND revoked=0 AND expires>?')
      .run(target, approver, y.id, now);
    if (moved.changes !== 1) throw new HttpError(409, 'merge-expired');
  }
  db.prepare('DELETE FROM users WHERE id IN (?,?)').run(...ids);
  db.prepare(
    `UPDATE users SET email=?,google_sub=?,google_email=?,tg_id=?,tg_username=?,display_name=?,name_custom=1,avatar=?,avatar_url=?,cursor_id=?,professional_tools=?,plan=?,plan_trial=?,plan_expires_at=?,trial_used_at=?,created_at=?,onboarding_complete=1 WHERE id=?`,
  ).run(
    x.email ?? y.email,
    x.google_sub ?? y.google_sub,
    x.google_email ?? y.google_email,
    x.tg_id ?? y.tg_id,
    x.tg_username ?? y.tg_username,
    keep.display_name,
    keep.avatar,
    keep.avatar_url,
    keep.cursor_id,
    keep.professional_tools,
    paid.plan,
    paid.plan_trial,
    paid.plan_expires_at,
    x.trial_used_at ?? y.trial_used_at,
    Math.min(x.created_at, y.created_at),
    target,
  );
  return getUser(db, target)!;
}

export function registerMerge(router: Router) {
  router.post('/api/auth/merge/start', (ctx) => {
    const hash = session(ctx);
    if (!ctx.app.rateLimit('merge:' + ctx.user!.id, 12, 600000)) throw new HttpError(429, 'rate-limited');
    const key = randomBytes(32).toString('base64url');
    records(ctx.app).set(key, { session: hash, owner: ctx.user!.id, expires: ctx.app.now() + 600000 });
    return { json: { key } };
  });
  router.post('/api/auth/merge/cancel', async (ctx) => {
    const key = ((await ctx.body()) as { key: string })?.key;
    attempt(ctx, key);
    records(ctx.app).delete(key);
    return { json: { ok: true } };
  });
  router.post('/api/auth/merge/preview', async (ctx) => {
    const a = attempt(ctx, ((await ctx.body()) as { key?: unknown })?.key);
    const data = inspect(ctx.app, a);
    a.preview = data.stamp;
    return { json: data.view };
  });
  router.post('/api/auth/merge/confirm', async (ctx) => {
    const body = (await ctx.body()) as { key: string; choice: number };
    if (body?.choice !== 0 && body?.choice !== 1) throw new HttpError(400, 'bad-request');
    const a = attempt(ctx, body.key);
    if (!a.preview || !a.other) throw new HttpError(409, 'merge-changed');
    const finishRooms = ctx.app.prepareMerge([a.owner, a.other]);
    const user = ctx.app.db
      .transaction(() => {
        const data = inspect(ctx.app, a);
        if (!a.preview || a.preview !== data.stamp || data.view.conflict) throw new HttpError(409, 'merge-changed');
        return combine(ctx.app, data, body.choice, a.approver);
      })
      .immediate();
    finishRooms();
    records(ctx.app).delete(body.key);
    return sessionReply(ctx, user, 'Объединение аккаунтов');
  });
}
