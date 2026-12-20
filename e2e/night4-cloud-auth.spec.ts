// Ночь №4: вход в аккаунт из окна первого входа и из «Профиля» — настоящий сервер Abax в процессе теста
// с dev-провайдерами (код почты в ответе, мгновенный вход тестовыми Telegram и Google).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { createAppServer, type AppServer } from '../server/app';
import { Board, continueOnboarding } from './fixtures';

let srv: AppServer;
let base = '';
let tmp = '';

test.beforeEach(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), 'abax-e2e-auth-'));
  srv = createAppServer({
    dbPath: ':memory:', assetsDir: path.join(tmp, 'assets'), jwtSecret: 'e2e-secret', devAuth: true,
    callsDevMode: true, livekitUrl: 'ws://127.0.0.1:7880', livekitApiKey: 'test', livekitApiSecret: 'test',
    staticDir: path.join(__dirname, '..', 'dist'),
  });
  base = (await srv.listen(0, '127.0.0.1')).url;
});
test.afterEach(async () => {
  await srv.close();
  rmSync(tmp, { recursive: true, force: true });
});

const errors: string[] = [];
test.afterEach(() => { expect(errors.splice(0), 'ошибки JS на страницах').toEqual([]); });

/** Новое устройство с облаком: окно первого входа появляется. */
async function device(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ru-RU' });
  await ctx.route(/^https:\/\/(api\.)?github\.com\//, r => r.abort());
  await ctx.addInitScript(url => localStorage.setItem('doska.apiUrl', url), base);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`${base}/`);
  await page.waitForFunction(() => !!(window as any).__doska);
  await expect(page.locator('#onboarding')).toBeVisible();
  return page;
}

/** Пользователь сервера по сессии этой страницы. */
const me = (page: Page) => page.evaluate(async api => {
  const r = await fetch(`${api}/api/me`, { headers: { Authorization: `Bearer ${localStorage.getItem('doska.session')}` } });
  return (await r.json()).user;
}, base);

test.describe('вход через облако (dev-провайдеры)', () => {
  test('возврат на другом устройстве, привязка и смена аккаунта без изменения профиля', async ({ browser }) => {
    test.slow();
    const first = await device(browser);
    const email = async (page: Page) => {
      await page.locator('.ob-step1 [data-provider="email"]').click();
      await page.locator('.ob-step1 .em-input').fill('returning@abax.example');
      await page.locator('.ob-step1 .em-go').click();
      const hint = page.locator('.ob-step1 .em-otp .ob-dev-hint');
      await expect(hint).toContainText('Режим разработки');
      await page.locator('.ob-step1 .em-code').fill(/(\d{6})/.exec((await hint.textContent())!)![1]);
    };
    await email(first);
    await expect(first.locator('#onboarding')).toHaveAttribute('data-step', '2');
    await first.locator('.ob-name').fill('Мария');
    await first.locator('.ob-step2 [data-cursor="lavender"]').click();
    await continueOnboarding(first);
    await expect.poll(async () => (await me(first)).onboardingComplete).toBe(true);
    expect(await me(first)).toMatchObject({ displayName: 'Мария', cursorId: 'lavender' });
    const second = await device(browser);
    try {
      await email(second);
      await expect(second.getByText('Вы вошли как Мария')).toBeVisible();
      await expect(second.locator('.ob-summary')).toContainText('в облаке');
      await expect(second.locator('.ob-name')).toHaveCount(0);
      await second.locator('.ob-link [data-provider="telegram"]').click();
      await expect(second.locator('.ob-link [data-provider="telegram"]')).toHaveCount(0);
      await expect(second.getByText('Вы вошли как Мария')).toBeVisible();
      await expect(second.locator('.ob-account-avatar .ua-circle')).toHaveText('🐳');
      await second.getByRole('button', { name: /Это не вы/ }).click();
      await expect(second.locator('#onboarding')).toHaveAttribute('data-step', '1');
      expect((await me(second)).isAnonymous).toBe(true);
      await second.locator('.ob-step1 [data-provider="telegram"]').click();
      await second.getByRole('button', { name: 'Начать работу' }).click();
      await expect(second.locator('#onboarding')).toHaveCount(0);
      await second.reload();
      await expect(second.locator('#toolbar .tool').first()).toBeVisible();
      await expect(second.locator('#onboarding')).toHaveCount(0);
      expect(await me(second)).toMatchObject({ displayName: 'Мария', cursorId: 'lavender', telegram: true });
    } finally {
      await first.context().close();
      await second.context().close();
    }
  });

  test('из подтверждения входа можно открыть второй проект без меню и повторной настройки', async ({ browser }) => {
    const first = await device(browser);
    try {
      first.setDefaultTimeout(6000);
      await first.evaluate(() => localStorage.setItem('abax.analytics-consent', 'rejected'));
      await first.locator('.ob-step1 .ob-google').click();
      await expect(first.locator('#onboarding')).toHaveAttribute('data-step', '2');
      await first.locator('.ob-name').fill('Анна Орлова');
      await first.locator('.ob-continue').click();
      await first.locator('.ob-subject-continue').click();
      await first.locator('.ob-step4 .pd-name').fill('Алгебра');
      await first.locator('.ob-create').click();
      await expect(first.locator('#onboarding')).toHaveCount(0);
      await expect.poll(() => first.evaluate(async () => {
        const headers = { Authorization: 'Bearer ' + localStorage.getItem('doska.session') };
        return (await (await fetch('/api/projects', { headers })).json()).projects[0]?.name;
      })).toBe('Алгебра');
      await new Board(first).home();
      await first.locator('#home .new-project').click();
      await first.locator('#project-dialog .pd-name').fill('Геометрия');
      await first.locator('#project-dialog .pd-create').click();
      await expect.poll(() => first.evaluate(async () => {
        const headers = { Authorization: 'Bearer ' + localStorage.getItem('doska.session') };
        return (await (await fetch('/api/projects', { headers })).json()).projects.length;
      })).toBe(2);
      const second = await device(browser);
      try {
        await second.setViewportSize({ width: 390, height: 844 });
        await second.locator('.ob-step1 .ob-google').click();
        await expect(second.locator('.ob-account-avatar .ua-circle')).toHaveText('🐼');
        const rows = second.locator('.ob-summary .project-row');
        await expect(rows.locator('.project-name')).toHaveText(['Геометрия', 'Алгебра']);
        await expect(rows.locator('button, .project-actions')).toHaveCount(0);
        await rows.last().click();
        await expect(second.locator('#onboarding')).toHaveCount(0);
        await expect(second.locator('#project-name')).toHaveValue('Алгебра');
        await second.reload();
        await expect(second.locator('#project-name')).toHaveValue('Алгебра');
      } finally { await second.context().close(); }
    } finally { await first.context().close(); }
  });

  test('фото Google подставляется при повторном входе и сохраняется в аккаунте', async ({ browser }) => {
    const page = await device(browser);
    try {
      srv.db.prepare(`INSERT INTO users (id, google_sub, display_name, plan, created_at, updated_at)
        VALUES ('returning', 'dev-google-1', 'Анна', 'free', 1, 1)`).run();
      const photo = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.getContext('2d')!.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL();
      });
      await page.context().route('**/api/me/provider-avatar', route => route.fulfill({ json: { photo } }));
      await page.locator('.ob-step1 .ob-google').click();
      await expect(page.locator('.ob-account-avatar img')).toBeVisible();
      expect((await me(page)).avatar).toMatch(/^data:image\/jpeg;base64,/);
    } finally { await page.context().close(); }
  });

  test('вход тестового пользователя одним нажатием без кода', async ({ browser }) => {
    const page = await device(browser);
    try {
      await page.getByRole('button', { name: 'Войти как тестовый пользователь' }).click();
      await expect(page.locator('#onboarding')).toHaveCount(0);
      await expect(page.locator('#toolbar .tool').first()).toBeVisible();
      expect(await me(page)).toMatchObject({ isAnonymous: false, displayName: 'Тестовый пользователь' });
      await expect.poll(() => page.evaluate(async () => {
        const headers = { Authorization: `Bearer ${localStorage.getItem('doska.session')}` };
        return (await (await fetch('/api/projects', { headers })).json()).projects.length;
      })).toBe(1);
      await page.locator('#btn-calls').click();
      await expect(page.getByRole('button', { name: 'Начать аудиозвонок' })).toBeVisible();
      await page.reload();
      await expect(page.locator('#toolbar .tool').first()).toBeVisible();
      await expect(page.locator('#onboarding')).toHaveCount(0);
    } finally { await page.context().close(); }
  });

  test('состав профессионального островка синхронизируется между двумя устройствами', async ({ browser }) => {
    const first = await device(browser);
    await first.locator('.ob-step1 [data-provider="google"]').click();
    await expect(first.locator('#onboarding')).toHaveAttribute('data-step', '2');
    await first.locator('.ob-continue').click();
    await first.getByRole('checkbox', { name: 'Математика' }).check();
    await first.locator('.ob-subject-continue').click();
    await first.locator('.ob-create').click();
    await expect.poll(async () => (await me(first)).professionalTools).toEqual({
      subjects: ['math'], tools: ['solids', 'formulas', 'coordinate-plane', 'trigonometric-circle'],
    });
    const token = await first.evaluate(() => localStorage.getItem('doska.session')!);

    const second = await browser.newContext();
    try {
      await second.addInitScript(({ url, session }) => {
        localStorage.setItem('doska.apiUrl', url);
        localStorage.setItem('doska.session', session);
        localStorage.setItem('doska.profile', JSON.stringify({ onboarded: true }));
        localStorage.setItem('doska.professional-tools.', JSON.stringify({ preferences: { subjects: [], tools: [] }, pending: false }));
      }, { url: base, session: token });
      const page = await second.newPage();
      await page.goto(base);
      await expect(page.locator('#btn-professional-solids')).toBeVisible();
      await expect(page.locator('#toolbar [data-tool="handwrittenMath"]')).toHaveCount(1);
      await expect(page.locator('#toolbar [data-tool="coordinatePlane"]')).toHaveCount(1);
      await page.locator('#btn-more-tools').click();
      await page.getByRole('button', { name: 'Убрать «Формулы»' }).click();
      await expect.poll(async () => (await me(page)).professionalTools).toEqual({
        subjects: ['math'], tools: ['solids', 'coordinate-plane', 'trigonometric-circle'],
      });
      await first.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(first.locator('#toolbar [data-tool="handwrittenMath"]')).toHaveCount(0);
      await expect(first.locator('#toolbar [data-tool="coordinatePlane"]')).toHaveCount(1);
    } finally {
      await second.close();
      await first.context().close();
    }
  });

  for (const how of ['ПКМ', 'Ctrl+V'] as const) {
    test(`код из буфера обмена (${how}): из текста письма остаются только 6 цифр`, async ({ browser }) => {
      const page = await device(browser);
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
      await page.locator('.ob-step1 [data-provider="email"]').click();
      await page.locator('.ob-step1 .em-input').fill('clip@abax.example');
      await page.locator('.ob-step1 .em-go').click();
      const hint = page.locator('.ob-step1 .em-otp .ob-dev-hint');
      await expect(hint).toContainText('Режим разработки: код');
      const code = /(\d{6})/.exec((await hint.textContent())!)![1];
      const text = `17.11.2026 - код для входа в Abax: ${code.slice(0, 3)} ${code.slice(3)}. Он действует 10 минут`;
      await page.evaluate(t => navigator.clipboard.writeText(t), text);
      await page.waitForTimeout(600);   // полоса «Код отправлен» делится на клетки
      if (how === 'ПКМ') await page.locator('.ob-step1 .em-code').click({ button: 'right' });
      else { await page.locator('.ob-step1 .em-code').focus(); await page.keyboard.press('Control+V'); }
      await expect(page.locator('#onboarding')).toHaveAttribute('data-step', '2');
      expect((await me(page)).email).toBe('clip@abax.example');
    });
  }

  test('почта на шаге 1 → шаг 2 «Создаём ваш профиль», привязка Telegram и возврат на шаг 2, имя уходит на сервер', async ({ browser }) => {
    const page = await device(browser);
    await page.locator('.ob-step1 [data-provider="email"]').click();
    await page.locator('.ob-step1 .em-input').fill('anya@mailinator.com');
    await page.locator('.ob-step1 .em-go').click();
    await expect(page.locator('.ob-step1 .em-help')).toHaveText('Укажите постоянный email, чтобы сохранить доступ к аккаунту.');
    await page.locator('.ob-step1 .em-input').fill('anya@abax.example');
    await page.locator('.ob-step1 .em-go').click();
    const hint = page.locator('.ob-step1 .em-otp .ob-dev-hint');
    await expect(hint).toContainText('Режим разработки: код');
    await expect(page.locator('.ob-step1 .em-hint')).toContainText('anya@abax.example');
    const code = /(\d{6})/.exec((await hint.textContent())!)![1];
    await page.locator('.ob-step1 .em-code').fill(code);
    await expect(page.locator('#onboarding')).toHaveAttribute('data-step', '2');
    await expect(page.locator('.ob-step2 .ob-title')).toHaveText('Создаём ваш профиль');
    await expect(page.locator('.ob-link [data-provider]')).toHaveCount(2);
    await expect(page.locator('.ob-link')).toContainText('в любой момент в Настройках');

    // имя и курсор до перехода к провайдеру сохраняются
    await page.locator('.ob-name').fill('Аня');
    await page.locator('.ob-step2 [data-cursor="lavender"]').click();
    await page.locator('.ob-link [data-provider="telegram"]').click();
    await page.waitForURL(u => u.pathname === '/' && !u.hash);
    await expect(page.locator('#onboarding')).toHaveAttribute('data-step', '2');
    await expect(page.locator('.ob-name')).toHaveValue('Аня');
    await expect(page.locator('.ob-step2 [data-cursor="lavender"]')).toHaveClass(/active/);
    await expect(page.locator('.ob-link [data-provider]')).toHaveCount(1); // остался Google
    expect(await me(page)).toMatchObject({ email: 'anya@abax.example', telegram: true });

    await continueOnboarding(page);
    await expect(page.locator('#onboarding')).toHaveCount(0);
    await expect.poll(async () => (await me(page)).displayName).toBe('Аня');
    expect(await me(page)).toMatchObject({ cursorId: 'lavender', nameCustom: true });
    await page.context().close();
  });

  test('Google на шаге 1: мгновенный dev-вход, шаг 2 с именем аккаунта; «Профиль» - способы входа и выход', async ({ browser }) => {
    const page = await device(browser);
    await page.locator('.ob-step1 [data-provider="google"]').click();
    await page.waitForURL(u => u.pathname === '/' && !u.hash);
    await expect(page.locator('#onboarding')).toHaveAttribute('data-step', '2');
    await expect(page.locator('.ob-name')).toHaveValue('Тестовый Google');
    await continueOnboarding(page);
    await expect(page.locator('#onboarding')).toHaveCount(0);
    await new Board(page).ready();

    await page.keyboard.press('Control+Comma');
    await page.locator('.sd-nav-item', { hasText: 'Профиль' }).click();
    await expect(page.locator('.ps-status')).toContainText('Вы вошли');
    await expect(page.locator('.ps-method[data-provider="google"]')).toContainText('привязан');
    await expect(page.locator('.ps-method[data-provider="email"] .ps-link')).toHaveText('Привязать');
    await page.locator('.ps-logout').click();
    await expect(page.locator('.ps-providers [data-provider]')).toHaveCount(3);
    await expect.poll(async () => await me(page)).toMatchObject({ isAnonymous: true });
    // профиль устройства после выхода остаётся
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('doska.profile')!).name)).toBe('Тестовый Google');
    await page.context().close();
  });

  test('вход из «Профиля» через Telegram возвращает в «Профиль» с сообщением', async ({ browser }) => {
    const page = await device(browser);
    await page.locator('.ob-skip').click();
    await continueOnboarding(page);
    await new Board(page).ready();
    await page.keyboard.press('Control+Comma');
    await page.locator('.sd-nav-item', { hasText: 'Профиль' }).click();
    await page.locator('.ps-providers [data-provider="telegram"]').click();
    await page.waitForURL(u => u.pathname === '/' && !u.hash);
    await expect(page.locator('#sd-title')).toHaveText('Профиль');
    await expect(page.locator('.ps-account .ob-msg')).toHaveText('Вы вошли в аккаунт');
    await expect(page.locator('.ps-method[data-provider="telegram"]')).toContainText('@abax_dev');
    await page.context().close();
  });
});
