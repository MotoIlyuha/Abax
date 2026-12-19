import { afterEach, expect, it } from 'vitest';
import { addInvite, anon, call, closeApps, makeApp, proj, putProject, setPlan } from './helpers';
import { DEV_GOOGLE } from '../../server/auth-flows';
afterEach(closeApps);
async function pair() {
  const app = await makeApp({ devAuth: true });
  const a = await anon(app),
    b = await anon(app);
  const email = 'merge@abax.example';
  app.db
    .prepare("UPDATE users SET email=?,display_name='Анна',name_custom=1,trial_used_at=4 WHERE id=?")
    .run(email, a.id);
  app.db
    .prepare("UPDATE users SET google_sub=?,display_name='Мария',name_custom=1,avatar='🦊' WHERE id=?")
    .run(DEV_GOOGLE.subject, b.id);
  const post = (path: string, body: unknown, token = a.token) =>
    call(app, 'POST', '/api/auth/' + path, body, { token });
  const { key } = (await post('merge/start', {})).body;
  const action = (path: string, token = a.token) => post('merge/' + path, { key, choice: 1 }, token);
  const mail = async () => {
    const code = (await post('email/start', { email })).body.devCode;
    return post('email/verify', { email, code, merge: key });
  };
  const google = async (merge?: string) => {
    const { flowId, secret, url } = (
      await post('flow', { provider: 'google', returnTo: 'https://abax.example/', merge })
    ).body;
    await fetch(url, { redirect: 'manual' });
    return post('flow/complete', { flowId, secret });
  };
  const verify = async () => {
    expect((await mail()).body).toEqual({ verified: true });
    expect((await google(key)).body).toEqual({ verified: true });
  };
  return { a, b, app, action, verify, mail, google, post, email, key };
}
it('переносит одноимённые проекты, ссылки, подписку и историю, прекращает старые сессии', async () => {
  const { a, b, app, action, verify, google, email, post } = await pair();
  for (const user of [a, b]) await putProject(app, user.token, proj(user.id, { name: 'Урок' }));
  addInvite(app, 'existing-link', a.id, a.id);
  setPlan(app, a.id, 'pro');
  app.db
    .prepare(
      "INSERT INTO payments(id,user_id,plan,days,amount,status,provider,created_at) VALUES ('p',?,'pro',30,100,'paid','dev',1)",
    )
    .run(a.id);
  await verify();
  expect((await action('confirm')).status).toBe(409);
  const preview = await action('preview');
  expect(preview.body.profiles).toMatchObject([
    { projects: 1, pages: 2 },
    { projects: 1, pages: 2 },
  ]);
  const done = await action('confirm');
  expect(done.body.user).toMatchObject({ displayName: 'Мария', avatar: '🦊', email, google: true, plan: 'pro' });
  const id = done.body.user.id;
  expect((await call(app, 'GET', '/api/projects', undefined, { token: done.body.token })).body.projects).toHaveLength(
    2,
  );
  expect(app.db.prepare('SELECT created_by FROM invites').get()).toEqual({ created_by: id });
  expect(app.db.prepare('SELECT user_id FROM payments').get()).toEqual({ user_id: id });
  expect(app.db.prepare('SELECT trial_used_at FROM users').get()).toEqual({ trial_used_at: 4 });
  for (const u of [a, b]) expect((await call(app, 'GET', '/api/me', undefined, { token: u.token })).status).toBe(401);
  expect((await action('confirm', done.body.token)).status).toBe(409);
  expect((await google()).body.user.id).toBe(id);
  const code = (await post('email/start', { email })).body.devCode;
  expect((await post('email/verify', { email, code })).body.user.id).toBe(id);
});
it('не раскрывает второй профиль без двух проверок, отмена необратимо закрывает запрос', async () => {
  const { action, b, mail, google, key, app } = await pair();
  expect((await google(key)).body.error).toBe('merge-wrong');
  expect((await action('preview')).status).toBe(409);
  await mail();
  expect((await mail()).body.error).toBe('merge-same');
  expect((await action('preview')).status).toBe(409);
  await google(key);
  expect((await action('preview', b.token)).status).toBe(409);
  expect((await action('cancel')).status).toBe(200);
  expect((await action('preview')).status).toBe(409);
  expect(app.db.prepare('SELECT count(*) n FROM users').get()).toEqual({ n: 2 });
});
it('блокирует конфликт тарифов и изменение после сверки, проверка истекает', async () => {
  const { action, a, b, app, verify } = await pair();
  await verify();
  await action('preview');
  setPlan(app, a.id, 'tutor');
  expect((await action('confirm')).status).toBe(409);
  setPlan(app, b.id, 'pro');
  expect((await action('preview')).body.conflict).toContain('подписки');
  expect((await action('confirm')).status).toBe(409);
  app.clock.t += 601000;
  expect((await action('preview')).body.error).toBe('merge-expired');
});
it('ошибка переноса откатывает даже ранее перемещённые доски', async () => {
  const { a, app, verify, action } = await pair();
  await putProject(app, a.token, proj('lesson'));
  await verify();
  await action('preview');
  app.db.exec("CREATE TRIGGER stop_merge BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT,'stop'); END");
  expect((await action('confirm')).status).toBe(500);
  expect(app.db.prepare('SELECT owner_id FROM projects').get()).toEqual({ owner_id: a.id });
  expect(app.db.prepare('SELECT count(*) n FROM users').get()).toEqual({ n: 2 });
});
it('QR объединения требует проверки первого аккаунта и отдельного согласия второго', async () => {
  const { post, mail, b, key, action } = await pair();
  const start = () => post('qr/start', { merge: key });
  expect((await start()).status).toBe(409);
  await mail();
  const t = (await start()).body;
  expect((await post('qr/inspect', t)).body.error).toBe('merge-same');
  expect((await post('qr/approve-merge', t, b.token)).status).toBe(403);
  expect((await post('qr/inspect', { key: t.number }, b.token)).body.mergeName).toBe('Анна');
  expect((await post('qr/approve', t, b.token)).status).toBe(400);
  expect((await post('qr/approve-merge', t, b.token)).status).toBe(200);
  expect((await post('qr/poll', t)).body).toEqual({ verified: true });
  expect((await post('qr/poll', t)).status).toBe(410);
  expect((await action('preview')).body.profiles).toHaveLength(2);
  await post('logout', {}, b.token);
  expect((await action('confirm')).status).toBe(409);
});
it('отказ и истечение QR оставляют оба профиля раздельными', async () => {
  const { post, mail, b, key, action, app } = await pair();
  await mail();
  const start = async () => (await post('qr/start', { merge: key })).body;
  const t = await start();
  await post('qr/inspect', t, b.token);
  await post('qr/reject', t, b.token);
  expect((await post('qr/poll', t)).body.denied).toBe(true);
  const next = await start();
  app.clock.t += 120001;
  expect((await post('qr/inspect', next, b.token)).status).toBe(410);
  expect((await action('preview')).status).toBe(409);
  expect(app.db.prepare('SELECT count(*) n FROM users').get()).toEqual({ n: 2 });
});
it('после объединения остаются два устройства, телефон можно отозвать отдельно', async () => {
  const { app, a, b, key, post, mail, action } = await pair();
  const other = await anon(app, b.device);
  expect(other.id).toBe(b.id);
  await mail();
  const ticket = (await post('qr/start', { merge: key })).body;
  await post('qr/inspect', ticket, b.token);
  await post('qr/approve-merge', ticket, b.token);
  await post('qr/poll', ticket);
  expect((await action('preview')).body.keepDevice).toBe(true);
  const merged = (await action('confirm')).body;
  const me = (token: string) => call(app, 'GET', '/api/me', undefined, { token });
  expect((await me(merged.token)).body.user.id).toBe(merged.user.id);
  expect((await me(b.token)).body.user.id).toBe(merged.user.id);
  expect((await me(other.token)).status).toBe(401);
  expect((await me(a.token)).status).toBe(401);
  const list = (await call(app, 'GET', '/api/devices', undefined, { token: b.token })).body;
  expect(list.devices).toHaveLength(2);
  await call(app, 'POST', '/api/devices/revoke', { id: list.current }, { token: merged.token });
  expect((await me(b.token)).status).toBe(401);
  expect((await me(merged.token)).status).toBe(200);
});
