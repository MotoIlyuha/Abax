import { test, expect, chromium, type Page } from '@playwright/test';
import { createAppServer } from '../server/app';
import { device, login, openAt, createInvite } from './night5-helpers';
import { Board } from './fixtures';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const LK_KEY = 'abax_admission_e2e_key';
const LK_SECRET = 'abax_admission_e2e_secret_at_least_32_chars';

function mockLiveKitTwirpFetch() {
  const rooms = new Map<string, Array<{ identity: string; name?: string }>>();
  const fn: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const method = url.split('/').pop();
    if (method === 'CreateRoom') {
      rooms.set(String(body.name), []);
      return new Response(JSON.stringify({ name: body.name }), { status: 200 });
    }
    if (method === 'ListParticipants') {
      const list = rooms.get(String(body.room));
      if (!list) return new Response(JSON.stringify({ code: 'not_found' }), { status: 404 });
      return new Response(JSON.stringify({ participants: list }), { status: 200 });
    }
    if (method === 'DeleteRoom') {
      rooms.delete(String(body.room));
      return new Response(JSON.stringify({}), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };
  return { fetch: fn, rooms };
}

test('Ручной допуск, отказ и закрытый вход в UI доски без доступа к медиакомнате', async () => {
  test.setTimeout(60000);
  const dir = mkdtempSync(path.join(tmpdir(), 'abax-call-adm-'));
  const lk = mockLiveKitTwirpFetch();
  const srv = createAppServer({
    dbPath: ':memory:',
    assetsDir: dir,
    staticDir: path.resolve('dist'),
    jwtSecret: 'test-admission-secret',
    devAuth: true,
    enforceLimits: false,
    callsEnabled: true,
    callsDevMode: true,
    livekitUrl: 'ws://127.0.0.1:7880',
    livekitApiKey: LK_KEY,
    livekitApiSecret: LK_SECRET,
    fetch: lk.fetch,
  });
  const base = (await srv.listen(0, '127.0.0.1')).url;
  srv.app.opts.publicWebUrl = base;
  const browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const errors: string[] = [];

  try {
    const owner = await login(base, 'teacher-adm@example.com');
    const teacherCtx = await device(browser, base, { session: owner.token, name: 'Анна' });
    const teacher = await openAt(teacherCtx, base + '/', errors);
    await new Board(teacher).rect(320, 220, 440, 300);
    const link = await createInvite(teacher);
    await teacher.locator('.share-close').click();

    const projectId = await teacher.evaluate(() => new URLSearchParams(location.search).get('p') || '');
    const boardId =
      projectId ||
      (
        (await (
          await fetch(base + '/api/projects', { headers: { Authorization: 'Bearer ' + owner.token } })
        ).json()) as { projects: Array<{ id: string }> }
      ).projects[0].id;

    // Ведущий создаёт звонок и включает ручной допуск
    const created = (await (
      await fetch(base + '/api/calls', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + owner.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: boardId, title: 'Допуск' }),
      })
    ).json()) as { call: { id: string } };
    const callId = created.call.id;

    const setManual = await fetch(`${base}/api/calls/${callId}/settings`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + owner.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ admissionMode: 'manual' }),
    });
    expect(setManual.status).toBe(200);

    // Гость открывает доску по приглашению; отслеживаем, что getUserMedia не вызывается до допуска
    const guestCtx = await device(browser, base, { name: 'Мария' });
    await guestCtx.addInitScript(() => {
      let mediaCalls = 0;
      const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => {
        mediaCalls++;
        return orig(c);
      };
      Object.assign(window, { __mediaCalls: () => mediaCalls });
    });
    const guest = await openAt(guestCtx, link, errors, 'guest');

    let tokenRequests = 0;
    guest.on('request', (req) => {
      if (new URL(req.url()).pathname.endsWith('/token')) tokenRequests++;
    });

    await guest.locator('.ns-action').filter({ hasText: 'Присоединиться' }).click({ timeout: 15000 });
    await guest.locator('.bc-primary').click();

    // Гость видит состояние ожидания в панели «Звонок» и не захватывает устройства / токен
    await expect(guest.locator('#side-panel')).toContainText('Ожидание подтверждения ведущего', { timeout: 10000 });
    await expect(guest.locator('.bc-status')).toHaveText('Ожидание подтверждения');
    expect(await guest.evaluate(() => (window as unknown as { __mediaCalls: () => number }).__mediaCalls())).toBe(0);
    expect(tokenRequests).toBe(0);

    // Сервер видит Марию в списке ожидающих у ведущего
    const hostState = (await (
      await fetch(`${base}/api/calls/${callId}/state`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + owner.token, 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).json()) as { waitingRequests: Array<{ identity: string; displayName: string }> };
    expect(hostState.waitingRequests).toHaveLength(1);
    expect(hostState.waitingRequests[0].displayName).toBe('Мария');

    // Ведущий отклоняет запрос Марии
    const reject = await fetch(`${base}/api/calls/${callId}/admission/decision`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + owner.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity: hostState.waitingRequests[0].identity, decision: 'reject' }),
    });
    expect(reject.status).toBe(200);

    // Гость получает отказ и не попадает в медиакомнату
    await expect(guest.locator('#side-panel')).toContainText('Ведущий отклонил запрос на вход в звонок.', {
      timeout: 10000,
    });
    await expect(guest.locator('.bc-panel')).toBeHidden();
    expect(tokenRequests).toBe(0);

    // Ведущий закрывает вход; повторная попытка входа блокируется
    const lock = await fetch(`${base}/api/calls/${callId}/settings`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + owner.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ entryLocked: true }),
    });
    expect(lock.status).toBe(200);

    await guest.locator('#btn-calls').click();
    await guest.locator('.bc-popup button').filter({ hasText: 'Присоединиться' }).click();
    await guest.locator('.bc-primary').click();
    await expect(guest.locator('#side-panel')).toContainText('Вход в звонок закрыт ведущим.', { timeout: 10000 });
    expect(tokenRequests).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Полный цикл допуска, закрытия входа и поднятых рук с LiveKit', async () => {
  test.skip(!process.env.LIVEKIT_E2E_URL, 'Нужен локальный LiveKit');
  test.setTimeout(120000);
  const dir = mkdtempSync(path.join(tmpdir(), 'abax-call-adm-lk-'));
  const srv = createAppServer({
    dbPath: ':memory:',
    assetsDir: dir,
    staticDir: path.resolve('dist'),
    jwtSecret: 'test-admission-lk-only',
    devAuth: true,
    enforceLimits: false,
    callsEnabled: true,
    callsDevMode: true,
    livekitUrl: process.env.LIVEKIT_E2E_URL,
    livekitApiKey: process.env.LIVEKIT_E2E_KEY,
    livekitApiSecret: process.env.LIVEKIT_E2E_SECRET,
  });
  const base = (await srv.listen(0, '127.0.0.1')).url;
  srv.app.opts.publicWebUrl = base;
  const browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const errors: string[] = [];
  const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true });

  try {
    const owner = await login(base, 'teacher-lk@example.com');
    const teacher = await openAt(
      await device(browser, base, { session: owner.token, name: 'Анна' }),
      base + '/',
      errors,
    );
    await new Board(teacher).rect(340, 240, 440, 320);
    const link = await createInvite(teacher);
    await teacher.locator('.share-close').click();

    await expect(async () => {
      await teacher.locator('#btn-calls').click();
      await expect(btn(teacher, 'Начать аудиозвонок')).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 15000 });
    await btn(teacher, 'Начать аудиозвонок').click();
    await teacher.locator('.bc-primary').click();
    await expect(teacher.locator('.bc-status')).toHaveText('Ждём собеседника', { timeout: 15000 });

    // Ведущий открывает панель «Звонок» и включает ручной допуск
    await btn(teacher, 'Участники звонка').click();
    await expect(teacher.locator('#side-panel')).toBeVisible();
    await btn(teacher, 'После подтверждения').click();
    await expect(btn(teacher, 'После подтверждения')).toHaveAttribute('aria-pressed', 'true');

    // Мария подключается и попадает в ожидание
    const maria = await openAt(await device(browser, base, { name: 'Мария' }), link, errors, 'guest');
    await maria.locator('.ns-action').filter({ hasText: 'Присоединиться' }).click({ timeout: 15000 });
    await maria.locator('.bc-primary').click();
    await expect(maria.locator('#side-panel')).toContainText('Ожидание подтверждения ведущего', { timeout: 10000 });

    // Ведущий видит Марию и принимает её
    await expect(teacher.locator('.bc-waiting-item')).toContainText('Мария', { timeout: 10000 });
    await teacher.locator('.bc-waiting-item').getByRole('button', { name: 'Принять' }).click();
    await expect(maria.locator('.bc-tile')).toHaveCount(2, { timeout: 15000 });

    // Ведущий закрывает вход; Мария остаётся, Иван не может войти
    await btn(teacher, 'Закрыть вход').click();
    await expect(btn(teacher, 'Открыть вход')).toHaveAttribute('aria-pressed', 'true');
    const ivan = await openAt(await device(browser, base, { name: 'Иван' }), link, errors, 'guest');
    await ivan.locator('.ns-action').filter({ hasText: 'Присоединиться' }).click({ timeout: 15000 });
    await ivan.locator('.bc-primary').click();
    await expect(ivan.locator('#side-panel')).toContainText('Вход в звонок закрыт ведущим.', { timeout: 10000 });
    await expect(maria.locator('.bc-tile')).toHaveCount(2);

    // Ведущий открывает вход и переключает на автоматический; Иван подключается
    await btn(teacher, 'Открыть вход').click();
    await btn(teacher, 'Автоматический вход').click();
    await ivan.locator('#btn-calls').click();
    await ivan.locator('.bc-popup button').filter({ hasText: 'Присоединиться' }).click();
    await ivan.locator('.bc-primary').click();
    await expect(teacher.locator('.bc-tile')).toHaveCount(3, { timeout: 15000 });

    // Мария, затем Иван поднимают руки; проверяем порядок и отображение у всех
    await btn(maria, 'Поднять руку').click();
    await expect(btn(maria, 'Опустить руку')).toBeVisible();
    await btn(ivan, 'Участники звонка').click();
    await btn(ivan, 'Поднять руку').click();
    await expect(teacher.locator('.bc-hand-name')).toHaveText(['Мария', 'Иван'], { timeout: 10000 });

    // При выходе Марии её поднятая рука сбрасывается
    await btn(maria, 'Выйти').click();
    await expect(teacher.locator('.bc-hand-name')).toHaveText(['Иван'], { timeout: 10000 });

    // Завершаем звонок
    await btn(teacher, 'Ещё').click();
    teacher.once('dialog', (d) => d.accept());
    await btn(teacher, 'Завершить для всех').click();
    await expect(ivan.locator('.bc-panel')).toBeHidden({ timeout: 12000 });
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
