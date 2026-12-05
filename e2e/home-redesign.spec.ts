import { Board, expect, test } from './fixtures';
import { createAppServer } from '../server/app';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

test('проекты: сортировка, дублирование, экспорт и повторный импорт', async ({ board, page }) => {
  await board.home();
  const home = page.locator('#home');
  const menu = home.getByRole('button', { name: /^Действия проекта/ });
  await menu.click();
  await expect(home.locator('.home-project-menu:popover-open')).toBeVisible();
  await expect(home.getByText('Страницы проекта', { exact: true })).toHaveCount(0);
  await home.getByRole('button', { name: 'Переименовать', exact: true }).click();
  await home.locator('.project-rename').fill('Материалы к уроку');
  await home.locator('.project-rename').press('Enter');
  await expect(home.locator('.project-name')).toHaveText('Материалы к уроку');

  await menu.click();
  await home.getByRole('button', { name: 'Дублировать', exact: true }).click();
  await expect(home).toBeHidden();
  const original = (await board.state()).projects.find((project) => project.name === 'Материалы к уроку');
  const copy = (await board.state()).project;
  expect(copy.name).toBe('Материалы к уроку (копия)');
  expect(copy.id).not.toBe(original?.id);

  await board.home();
  const sort = home.getByRole('button', { name: 'Сортировка проектов' });
  await sort.click();
  await page.getByRole('listbox', { name: 'Сортировка проектов' }).getByRole('option', { name: 'По названию' }).click();
  const list = home.getByRole('button', { name: 'Списком' });
  await list.click();
  await expect(home.locator('.project-name')).toHaveText(['Материалы к уроку', 'Материалы к уроку (копия)']);

  await page.reload();
  await board.ready();
  await board.home();
  await expect(list).toHaveAttribute('aria-pressed', 'true');
  await expect(sort).toHaveAttribute('data-value', 'name');
  await menu.first().click();
  const downloaded = page.waitForEvent('download');
  await home.getByRole('button', { name: 'Экспортировать файл' }).click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe('Материалы к уроку.json');
  const chooser = page.waitForEvent('filechooser');
  await home.getByRole('button', { name: 'Импорт', exact: true }).click();
  await (await chooser).setFiles((await file.path())!);
  await expect(home).toBeHidden();
  expect((await board.state()).project.id).not.toBe(original?.id);
  expect((await board.state()).project.name).toBe('Материалы к уроку');
});

test('пример хранится отдельно, коэффициент сбрасывается, копия подчиняется лимиту', async ({ board, page }) => {
  await board.home();
  const home = page.locator('#home');
  const math = home.locator('.home-discovery').getByRole('button', { name: /Графики и объём/ });
  await expect(home.locator('.home-example')).toHaveCount(4);
  const initial = (await board.state()).projects.length;
  await math.click();
  const dialog = page.getByRole('dialog', { name: 'Графики и объём' });
  const coefficient = dialog.getByRole('slider', { name: /Коэффициент/ });
  const copy = dialog.getByRole('button', { name: 'Создать копию' });
  await expect(copy.getByText('Pro')).toBeHidden();
  await expect(coefficient).toHaveValue('0.5');
  await coefficient.press('End');
  await expect(coefficient).toHaveValue('1.5');
  await dialog.getByRole('button', { name: 'Закрыть' }).click();
  expect((await board.state()).projects).toHaveLength(initial);
  await math.click();
  await expect(coefficient).toHaveValue('0.5');
  await dialog.getByRole('button', { name: 'Создать копию' }).click();
  await expect(home).toBeHidden();
  expect((await board.state()).projects).toHaveLength(initial + 1);
  expect((await board.elements()).map((element) => element.type)).toContain('coordinatePlane');
  await board.home();
  await math.click();
  await dialog.getByRole('button', { name: 'Создать копию' }).click();
  await expect(home).toBeHidden();
  await board.home();
  const create = home.getByRole('button', { name: 'Новый проект' });
  await expect(create.getByText('Pro')).toBeVisible();
  await math.click();
  await expect(copy.getByText('Pro')).toBeVisible();
  await copy.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#plans-dialog')).toBeVisible();
  expect((await board.state()).projects).toHaveLength(initial + 2);
});

test('узкий экран: меню гостя, окно тарифов и предложение Tutor', async ({ board, page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await board.home();
  const home = page.locator('#home');
  expect(await home.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(360);
  await home.getByRole('button', { name: 'Меню профиля' }).click();
  await expect(page.locator('#avatar-menu')).toContainText('Гостевой режим');
  await expect(page.locator('#avatar-menu')).toContainText('Войти в аккаунт');
  await page.locator('#avatar-menu').getByRole('menuitem', { name: 'Abax Tutor' }).click();
  await expect(page.locator('#tutor-offer')).toBeVisible();
  await page.keyboard.press('Escape');
  await home.getByRole('button', { name: 'Бесплатный' }).click();
  await expect(page.locator('#plans-dialog')).toBeVisible();
});

test('офлайн-каталог остаётся доступным и позволяет повторить загрузку превью', async ({ board, page, context }) => {
  const initial = (await board.state()).project.id;
  const source = await page.evaluate((id) => {
    const key = 'doska.p.' + id;
    const saved = localStorage.getItem(key)!;
    const projects = JSON.parse(localStorage.getItem('doska.projects')!);
    const meta = projects.find((project: { id: string }) => project.id === id);
    localStorage.setItem(
      'doska.projects',
      JSON.stringify([...projects, { ...meta, id: 'preview-retry', name: 'Эскиз урока' }]),
    );
    localStorage.setItem('doska.last', JSON.stringify({ pid: id }));
    return JSON.stringify({ ...JSON.parse(saved), id: 'preview-retry', name: 'Эскиз урока' });
  }, initial);
  await page.reload();
  await board.ready();
  await board.home();
  const home = page.locator('#home');
  const card = home.locator('.project-card[data-project="preview-retry"]');
  const retry = card.getByRole('button', { name: 'Повторить', exact: true });
  await expect(retry).toBeVisible();
  await context.setOffline(true);
  try {
    await expect(home).toContainText('Нет подключения');
    await page.evaluate((value) => localStorage.setItem('doska.p.preview-retry', value), source);
    await retry.click();
    await expect(card.locator('.carousel-slide canvas')).toBeVisible();
    await expect(retry).toHaveCount(0);
  } finally {
    await context.setOffline(false);
  }
});

test('вошедший пользователь с Tutor открывает кабинет из меню', async ({ page, context }) => {
  const directory = mkdtempSync(join(tmpdir(), 'abax-home-account-'));
  const server = createAppServer({
    dbPath: ':memory:',
    staticDir: join(__dirname, '..', 'dist'),
    assetsDir: join(directory, 'assets'),
    jwtSecret: 'home-e2e-account',
    enforceLimits: true,
  });
  try {
    const { url } = await server.listen(0, '127.0.0.1');
    const response = await fetch(url + '/api/auth/anon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken: 'abax-home-tutor-test-device-local-1234567890123456789' }),
    });
    const auth = await response.json();
    server.db.prepare("UPDATE users SET email = 'home@example.com', plan = 'tutor' WHERE id = ?").run(auth.user.id);
    await context.addInitScript(
      ({ url, token }) => {
        localStorage.setItem('doska.apiUrl', url);
        localStorage.setItem('doska.session', token);
      },
      { url, token: auth.token },
    );
    const board = new Board(page);
    await board.open(url, null);
    await board.home();
    await expect(page.locator('#home .home-tier')).toHaveText('Tutor');
    await page.locator('#home .home-avatar').click();
    await expect(page.locator('#avatar-menu')).toContainText('Выйти из аккаунта');
    await page.locator('#avatar-menu').getByRole('menuitem', { name: 'Abax Tutor' }).click();
    await page.waitForURL(/route=tutor/);
  } finally {
    await server.close();
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
