import { afterEach, it, expect } from 'vitest';
import { anon, call, closeApps, makeApp } from './helpers';
afterEach(closeApps);
async function setup() {
  const app = await makeApp();
  const phone = await anon(app),
    browser = await anon(app);
  app.db.prepare("UPDATE users SET email='devices@example.org' WHERE id=?").run(phone.id);
  const qr = (action: string, body: unknown = {}, token = browser.token) =>
    call(app, 'POST', '/api/auth/qr/' + action, body, { token });
  const start = async () => (await qr('start')).body;
  const devices = (token = phone.token) => call(app, 'GET', '/api/devices', undefined, { token });
  const revoke = (body: unknown, token = phone.token) => call(app, 'POST', '/api/devices/revoke', body, { token });
  return { app, phone, browser, qr, start, devices, revoke };
}
it('код для камеры и ручной ввод требуют явного подтверждения, секрет остаётся в первом браузере', async () => {
  const { app, phone, browser, qr, start, devices, revoke } = await setup();
  const t = await start();
  expect((await qr('start', {}, phone.token)).status).toBe(409);
  expect((await qr('inspect', t)).status).toBe(403);
  for (const key of [t.key, t.number])
    expect((await qr('inspect', { key }, phone.token)).body).toEqual({
      key: t.key,
      check: t.check,
      device: expect.any(String),
    });
  expect((await qr('approve', { key: t.key, check: '0000' }, phone.token)).status).toBe(400);
  expect((await qr('poll', t)).body).toEqual({ pending: true });
  expect((await qr('approve', t, phone.token)).status).toBe(200);
  expect((await qr('poll', { key: t.key })).status).toBe(403);
  expect((await qr('poll', t, phone.token)).status).toBe(403);
  const result = await qr('poll', t);
  expect(result.body.user.id).toBe(phone.id);
  const token = result.body.token;
  expect((await qr('poll', t, token)).status).toBe(410);
  const list = (await devices()).body;
  expect(list.devices).toHaveLength(2);
  const id = (await devices(token)).body.current;
  expect(id).not.toBe(list.current);
  expect((await revoke({ id: list.current })).status).toBe(400);
  expect((await revoke({ id })).status).toBe(200);
  expect((await devices(token)).status).toBe(401);
  expect((await devices()).body.devices).toHaveLength(1);
  expect((await anon(app, browser.device)).id).not.toBe(phone.id);
});
it('отклонение, отмена, перевыпуск и истечение кода не дают доступ', async () => {
  const { app, phone, qr, start } = await setup();
  let t = await start();
  await qr('reject', t, phone.token);
  expect((await qr('approve', t, phone.token)).status).toBe(410);
  expect((await qr('poll', t)).body).toEqual({ denied: true });
  t = await start();
  await qr('cancel', t);
  expect((await qr('inspect', t, phone.token)).status).toBe(410);
  t = await start();
  const next = await start();
  expect((await qr('poll', t)).status).toBe(410);
  app.clock.t += 120000;
  expect((await qr('approve', next, phone.token)).status).toBe(410);
  expect((await qr('poll', next)).status).toBe(410);
});
it('массовый выход оставляет только текущий сеанс и не восстанавливает вход по ключу гостя', async () => {
  const { app, phone, devices, revoke } = await setup();
  const other = await anon(app, phone.device);
  expect(other.token).not.toBe(phone.token);
  expect((await devices()).body.devices).toHaveLength(2);
  await revoke({ others: true });
  expect((await devices(other.token)).status).toBe(401);
  expect((await devices()).body.devices).toHaveLength(1);
  expect((await anon(app, phone.device)).id).not.toBe(phone.id);
});
it('выход подтверждающего устройства до выдачи сессии отменяет вход', async () => {
  const { app, phone, qr, start, devices } = await setup();
  const t = await start();
  await qr('approve', t, phone.token);
  await call(app, 'POST', '/api/auth/logout', {}, { token: phone.token });
  expect((await devices()).status).toBe(401);
  expect((await qr('poll', t)).status).toBe(410);
});
