// Профиль на сервере (Ночь №4): миграция V2, PATCH /api/me, имя провайдера не затирает своё.
import { afterEach, describe, expect, it } from 'vitest';
import { signTelegramPayload } from '../../server/auth';
import Database from 'better-sqlite3';
import { migrate, openDb } from '../../server/db';
import { BOT_TOKEN, anon, call, closeApps, makeApp, setPlan } from './helpers';

afterEach(closeApps);

function tgPayload(now: number, over: Record<string, string | number> = {}) {
  const fields: Record<string, string | number> = { id: 777001, first_name: 'Анна', last_name: 'Иванова', username: 'anna_i', auth_date: Math.floor(now / 1000), ...over };
  return { ...fields, hash: signTelegramPayload(fields, BOT_TOKEN) };
}

describe('миграция V2', () => {
  it('колонки профиля и таблицы входа; повторное открытие не ломает базу', () => {
    const db = openDb(':memory:');
    expect(db.pragma('user_version', { simple: true })).toBe(21);
    const cols = (db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map(c => c.name);
    expect(cols).toEqual(expect.arrayContaining(['cursor_id', 'name_custom', 'email', 'google_sub']));
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(t => t.name);
    expect(tables).toEqual(expect.arrayContaining(['email_codes', 'auth_flows']));
    db.close();
  });
});

describe('миграция V3 (Ночь №5)', () => {
  it('поверх базы V2: данные целы, у приглашений вид link, новые колонка и таблица', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(db, 2);
    expect(db.pragma('user_version', { simple: true })).toBe(2);
    db.prepare("INSERT INTO users (id, display_name, plan, created_at, updated_at, email) VALUES ('u1', 'Анна', 'free', 1, 1, 'a@b.ru')").run();
    db.prepare("INSERT INTO projects (id, owner_id, title, rev, data_json, created_at, updated_at) VALUES ('p1', 'u1', 'Доска', 1, '{}', 1, 1)").run();
    db.prepare("INSERT INTO invites (token, project_id, created_by, created_at) VALUES ('t1', 'p1', 'u1', 1)").run();
    migrate(db, 3);
    expect(db.pragma('user_version', { simple: true })).toBe(3);
    expect(db.prepare('SELECT display_name, email, google_email FROM users').get()).toEqual({ display_name: 'Анна', email: 'a@b.ru', google_email: null });
    expect(db.prepare('SELECT token, kind FROM invites').get()).toEqual({ token: 't1', kind: 'link' });
    expect(db.prepare('SELECT title FROM projects').get()).toEqual({ title: 'Доска' });
    const cols = (db.prepare('PRAGMA table_info(project_email_invites)').all() as { name: string }[]).map(c => c.name);
    expect(cols).toEqual(expect.arrayContaining(['id', 'project_id', 'host_user_id', 'email', 'role', 'token', 'status', 'created_at', 'updated_at']));
    // приглашение по почте ссылается на свой токен; одно на адрес в проекте
    db.prepare("INSERT INTO invites (token, project_id, created_by, created_at, kind) VALUES ('t2', 'p1', 'u1', 2, 'email')").run();
    db.prepare("INSERT INTO project_email_invites (id, project_id, host_user_id, email, role, token, created_at, updated_at) VALUES ('e1', 'p1', 'u1', 's@x.ru', 'view', 't2', 2, 2)").run();
    expect(db.prepare('SELECT status FROM project_email_invites').get()).toEqual({ status: 'pending' });
    expect(() => db.prepare("INSERT INTO project_email_invites (id, project_id, host_user_id, email, role, token, created_at, updated_at) VALUES ('e2', 'p1', 'u1', 's@x.ru', 'view', 't1', 2, 2)").run()).toThrow();
    migrate(db, 3); // повторно — без изменений
    expect(db.pragma('user_version', { simple: true })).toBe(3);
    db.close();
  });
});

describe('миграция V4 (Ночь №6)', () => {
  it('поверх базы V3: приглашения целы и включены, новые колонки и таблица именных адресов', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(db, 3);
    db.prepare("INSERT INTO users (id, display_name, plan, created_at, updated_at) VALUES ('u1', 'Анна', 'pro', 1, 1)").run();
    db.prepare("INSERT INTO projects (id, owner_id, title, rev, data_json, created_at, updated_at) VALUES ('p1', 'u1', 'Доска', 1, '{}', 1, 1)").run();
    db.prepare("INSERT INTO invites (token, project_id, created_by, created_at, default_role) VALUES ('t1', 'p1', 'u1', 1, 'view')").run();
    migrate(db, 4);
    expect(db.pragma('user_version', { simple: true })).toBe(4);
    expect(db.prepare('SELECT token, kind, default_role, disabled_at, last_used_at FROM invites').get())
      .toEqual({ token: 't1', kind: 'link', default_role: 'view', disabled_at: null, last_used_at: null });
    db.prepare("INSERT INTO public_aliases (alias, project_id, owner_id, created_at, updated_at) VALUES ('physics-9a', 'p1', 'u1', 2, 2)").run();
    expect(db.prepare('SELECT state FROM public_aliases').get()).toEqual({ state: 'active' });
    expect(() => db.prepare("INSERT INTO public_aliases (alias, project_id, owner_id, created_at, updated_at) VALUES ('physics-9a', 'p1', 'u1', 3, 3)").run()).toThrow();
    // удаление аккаунта оставляет адрес надгробием (owner_id = NULL), а не освобождает его
    db.prepare('DELETE FROM projects').run();
    db.prepare('DELETE FROM invites').run();
    db.prepare('DELETE FROM users').run();
    expect(db.prepare('SELECT alias, project_id, owner_id FROM public_aliases').get()).toEqual({ alias: 'physics-9a', project_id: null, owner_id: null });
    migrate(db, 4);
    expect(db.pragma('user_version', { simple: true })).toBe(4);
    db.close();
  });
});

describe('миграция V5 (модерация именных адресов)', () => {
  it('поверх базы V4: адреса целы и не заблокированы, есть колонки блокировки и индекс по дате создания', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(db, 4);
    db.prepare("INSERT INTO users (id, display_name, plan, created_at, updated_at) VALUES ('u1', 'Анна', 'pro', 1, 1)").run();
    db.prepare("INSERT INTO projects (id, owner_id, title, rev, data_json, created_at, updated_at) VALUES ('p1', 'u1', 'Доска', 1, '{}', 1, 1)").run();
    db.prepare("INSERT INTO public_aliases (alias, project_id, owner_id, created_at, updated_at) VALUES ('geo', 'p1', 'u1', 2, 2)").run();
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(21);
    expect(db.prepare('SELECT alias, owner_id, state, created_at, blocked_at, blocked_reason FROM public_aliases').get())
      .toEqual({ alias: 'geo', owner_id: 'u1', state: 'active', created_at: 2, blocked_at: null, blocked_reason: null });
    const idx = (db.prepare('PRAGMA index_list(public_aliases)').all() as { name: string }[]).map(i => i.name);
    expect(idx).toContain('idx_aliases_created');
    db.close();
  });
});

describe('миграция V6 (свой аватар)', () => {
  it('поверх базы V5: пользователи целы, аватар пустой', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(db, 5);
    db.prepare("INSERT INTO users (id, display_name, plan, created_at, updated_at) VALUES ('u1', 'Анна', 'free', 1, 1)").run();
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(21);
    expect(db.prepare('SELECT display_name, avatar FROM users').get()).toEqual({ display_name: 'Анна', avatar: null });
    db.close();
  });
});

describe('GET/PATCH /api/me', () => {
  it('запоздавшее фото провайдера не заменяет свой аватар и не переходит в другой аккаунт', async () => {
    const app = await makeApp();
    const login = await call(app, 'POST', '/api/auth/telegram', tgPayload(app.clock.t));
    const patch = (body: unknown) => call(app, 'PATCH', '/api/me', body, { token: login.body.token });
    expect((await patch({ avatar: '🐼', providerAvatarOwner: 'other' })).status).toBe(409);
    await patch({ avatar: '🦊' });
    expect((await patch({ avatar: '🐼', providerAvatarOwner: login.body.user.id })).body.user.avatar).toBe('🦊');
  });

  it('помнит завершение знакомства только для своего аккаунта', async () => {
    const app = await makeApp();
    const login = () => call(app, 'POST', '/api/auth/telegram', tgPayload(app.clock.t));
    const first = await login();
    expect(first.body.user.onboardingComplete).toBe(false);
    const patch = (onboardingOwner: string) => call(app, 'PATCH', '/api/me', { onboardingOwner }, { token: first.body.token });
    expect((await patch('other')).status).toBe(409);
    expect((await login()).body.user.onboardingComplete).toBe(false);
    expect((await patch(first.body.user.id)).status).toBe(200);
    expect((await login()).body.user.onboardingComplete).toBe(true);
  });

  it('у прежних аккаунтов знакомство уже завершено', () => {
    const db = new Database(':memory:');
    migrate(db, 20);
    db.prepare("INSERT INTO users (id, email, display_name, plan, created_at, updated_at) VALUES ('old', 'old@abax.example', 'Анна', 'free', 1, 1)").run();
    migrate(db);
    expect(db.prepare('SELECT onboarding_complete FROM users').get()).toEqual({ onboarding_complete: 1 });
    db.close();
  });

  it('сохраняет профессиональные инструменты только в своём аккаунте и переносит гостевой выбор в пустой профиль', async () => {
    const app = await makeApp();
    const a = await anon(app);
    const initial = { subjects: ['math'], tools: ['solids', 'formulas', 'formulas'] };
    const body = { professionalTools: initial, professionalToolsOwner: a.body.user.id, professionalToolsIfUnset: true };
    const patch = (data: unknown) => call(app, 'PATCH', '/api/me', data, { token: a.token });
    expect((await patch(body)).status).toBe(403);
    app.db.prepare('UPDATE users SET email = ? WHERE id = ?').run('profile@abax.example', a.body.user.id);
    expect((await patch({ ...body, professionalToolsOwner: 'another-account' })).status).toBe(409);
    expect((await patch({ ...body, professionalTools: { subjects: [123], tools: [] } })).status).toBe(400);
    const saved = await patch(body);
    expect(saved.body.user.professionalTools).toEqual({ subjects: ['math'], tools: ['solids', 'formulas'] });
    const empty = { subjects: [], tools: [] };
    expect((await patch({ ...body, professionalTools: empty })).body.user.professionalTools).toEqual(saved.body.user.professionalTools);
    expect((await patch({ ...body, professionalTools: empty, professionalToolsIfUnset: false })).body.user.professionalTools).toEqual(empty);
    const me = await call(app, 'GET', '/api/me', undefined, { token: a.token });
    expect(me.body.user.professionalTools).toEqual(empty);
  });

  it('новый пользователь: классический курсор, имя не своё, способов входа нет', async () => {
    const app = await makeApp();
    const a = await anon(app);
    expect(a.body.user).toMatchObject({ cursorId: 'default', nameCustom: false, email: null, telegram: false, google: false, isAnonymous: true });
  });

  it('имя и бесплатный курсор сохраняются; имя нормализуется', async () => {
    const app = await makeApp();
    const a = await anon(app);
    const r = await call(app, 'PATCH', '/api/me', { displayName: '  Бодрый‮   Енот ', cursorId: 'mint' }, { token: a.token });
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ displayName: 'Бодрый Енот', nameCustom: true, cursorId: 'mint' });
    const me = await call(app, 'GET', '/api/me', undefined, { token: a.token });
    expect(me.body.user).toMatchObject({ displayName: 'Бодрый Енот', cursorId: 'mint' });
    const long = await call(app, 'PATCH', '/api/me', { displayName: 'я'.repeat(100) }, { token: a.token });
    expect(Array.from(long.body.user.displayName)).toHaveLength(32);
  });

  it('ошибки: без сессии 401, пустое имя, неизвестный курсор, Pro без тарифа', async () => {
    const app = await makeApp();
    const a = await anon(app);
    expect((await call(app, 'PATCH', '/api/me', { displayName: 'X' })).status).toBe(401);
    expect((await call(app, 'PATCH', '/api/me', { displayName: '   ' }, { token: a.token })).body.error).toBe('bad-name');
    expect((await call(app, 'PATCH', '/api/me', { cursorId: '<x>' }, { token: a.token })).body.error).toBe('bad-cursor');
    const pro = await call(app, 'PATCH', '/api/me', { cursorId: 'neon' }, { token: a.token });
    expect(pro.status).toBe(403);
    expect(pro.body.error).toBe('plan-cursor');
    expect((await call(app, 'GET', '/api/me', undefined, { token: a.token })).body.user.cursorId).toBe('default');
  });

  it('Pro-курсор на тарифе pro; после истечения тарифа выбор сохраняется', async () => {
    const app = await makeApp();
    const a = await anon(app);
    setPlan(app, a.id, 'pro', app.clock.t + 1000);
    const r = await call(app, 'PATCH', '/api/me', { cursorId: 'aurora' }, { token: a.token });
    expect(r.body.user.cursorId).toBe('aurora');
    app.clock.t += 2000;
    const me = await call(app, 'GET', '/api/me', undefined, { token: a.token });
    expect(me.body.plan).toBe('free');
    expect(me.body.user.cursorId).toBe('aurora'); // хранится; действующий курсор клиент понизит сам
  });

  it('dev-провайдеры разрешают Pro-курсор без тарифа', async () => {
    const app = await makeApp({ devAuth: true });
    const a = await anon(app);
    expect((await call(app, 'PATCH', '/api/me', { cursorId: 'gold' }, { token: a.token })).body.user.cursorId).toBe('gold');
  });

  it('аватар: смайл и фото сохраняются, null возвращает буквы, чужое отклоняется', async () => {
    const app = await makeApp();
    const a = await anon(app);
    expect(a.body.user.avatar).toBeNull();
    const smile = await call(app, 'PATCH', '/api/me', { avatar: '🦊' }, { token: a.token });
    expect(smile.status).toBe(200);
    expect(smile.body.user.avatar).toBe('🦊');
    const photo = `data:image/jpeg;base64,${'A'.repeat(20000)}`;
    expect((await call(app, 'PATCH', '/api/me', { avatar: photo }, { token: a.token })).body.user.avatar).toBe(photo);
    expect((await call(app, 'GET', '/api/me', undefined, { token: a.token })).body.user.avatar).toBe(photo);
    for (const bad of ['привет', '<img>', 'data:image/svg+xml;base64,PHN2Zz4=', 'javascript:alert(1)', 5]) {
      expect((await call(app, 'PATCH', '/api/me', { avatar: bad }, { token: a.token })).body.error).toBe('bad-avatar');
    }
    expect((await call(app, 'PATCH', '/api/me', { avatar: null }, { token: a.token })).body.user.avatar).toBeNull();
  });

  it('CORS разрешает PATCH', async () => {
    const app = await makeApp();
    const r = await call(app, 'OPTIONS', '/api/me');
    expect(r.headers.get('access-control-allow-methods')).toContain('PATCH');
  });
});

describe('имя от Telegram и своё имя', () => {
  it('вход через Telegram не перезаписывает имя, заданное пользователем', async () => {
    const app = await makeApp();
    const a = await anon(app);
    await call(app, 'PATCH', '/api/me', { displayName: 'Капибара' }, { token: a.token });
    const t = await call(app, 'POST', '/api/auth/telegram', tgPayload(app.clock.t), { token: a.token });
    expect(t.body.user).toMatchObject({ id: a.id, displayName: 'Капибара', telegram: true, isAnonymous: false });
    const again = await call(app, 'POST', '/api/auth/telegram', tgPayload(app.clock.t, { first_name: 'Аня' }));
    expect(again.body.user.displayName).toBe('Капибара');
  });

  it('без своего имени имя берётся из Telegram (до 32 символов)', async () => {
    const app = await makeApp();
    const t = await call(app, 'POST', '/api/auth/telegram', tgPayload(app.clock.t, { first_name: 'Ж'.repeat(50) }));
    expect(t.body.user.nameCustom).toBe(false);
    expect(Array.from(t.body.user.displayName as string).length).toBeLessThanOrEqual(32);
  });
});

describe('миграция V7 (личные права участника на страницы)', () => {
  it('поверх базы V6: данные целы, новая таблица пуста и чистится вместе с доской', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(db, 6);
    db.prepare("INSERT INTO users (id, display_name, plan, created_at, updated_at) VALUES ('u1', 'Анна', 'pro', 1, 1)").run();
    db.prepare("INSERT INTO users (id, display_name, plan, created_at, updated_at) VALUES ('u2', 'Боря', 'free', 1, 1)").run();
    db.prepare("INSERT INTO projects (id, owner_id, title, rev, data_json, created_at, updated_at) VALUES ('p1', 'u1', 'Доска', 1, '{}', 1, 1)").run();
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(21);
    expect(db.prepare('SELECT title FROM projects').get()).toEqual({ title: 'Доска' });
    db.prepare("INSERT INTO member_page_rights (project_id, user_id, page_rights_json, updated_at) VALUES ('p1', 'u2', '{\"pg\":\"hidden\"}', 2)").run();
    db.prepare("DELETE FROM projects WHERE id = 'p1'").run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM member_page_rights').get()).toEqual({ n: 0 });
    db.close();
  });
});

describe('миграция V8 (подписка)', () => {
  it('поверх базы V7: тарифы целы, пробный период не взят, платежей и промокодов нет', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(db, 7);
    db.prepare("INSERT INTO users (id, display_name, plan, plan_expires_at, created_at, updated_at) VALUES ('u1', 'Анна', 'pro', 99, 1, 1)").run();
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(21);
    expect(db.prepare('SELECT plan, plan_expires_at, plan_trial, trial_used_at FROM users').get()).toEqual({ plan: 'pro', plan_expires_at: 99, plan_trial: 0, trial_used_at: null });
    for (const t of ['payments', 'promo_codes', 'promo_redemptions']) expect(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()).toEqual({ n: 0 });
    // один промокод — одна активация на аккаунт
    db.prepare("INSERT INTO promo_redemptions (user_id, code, plan, days, redeemed_at) VALUES ('u1', 'A-1', 'pro', 7, 1)").run();
    expect(() => db.prepare("INSERT INTO promo_redemptions (user_id, code, plan, days, redeemed_at) VALUES ('u1', 'A-1', 'pro', 7, 2)").run()).toThrow();
    db.prepare("DELETE FROM users WHERE id = 'u1'").run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM promo_redemptions').get()).toEqual({ n: 0 });
    db.close();
  });
});
