import { test, expect, type Page } from '@playwright/test';
import { Board } from './fixtures';

const titlebar = (page: Page) => page.locator('#desktop-titlebar');
const tabs = (page: Page) => titlebar(page).locator('.desktop-tab-open');
const menu = (page: Page) => page.locator('#desktop-tab-menu:popover-open');

async function open(page: Page, desktop: boolean): Promise<Board> {
  await page.addInitScript((showDesktop) => {
    localStorage.setItem('doska.experiments', '1');
    localStorage.setItem('doska.enforceLimits', '0');
    // Chromium проверяет общую часть интерфейса после обнаружения оболочки.
    if (showDesktop) {
      (window as Window & { abaxWindowTitlebar?: boolean }).abaxWindowTitlebar = true;
      document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('desktop-titlebar')!.hidden = false;
      });
    }
  }, desktop);
  const board = new Board(page);
  await board.open('/', null);
  await expect(page.locator('#startup')).toBeHidden();
  return board;
}

async function submitProject(page: Page, name: string): Promise<void> {
  await titlebar(page).getByRole('button', { name: 'Добавить вкладку' }).click();
  await menu(page).getByRole('menuitem', { name: 'Создать проект' }).click();
  await expect(titlebar(page).locator('#desktop-projects')).toBeHidden();
  await page.getByLabel('Название проекта', { exact: true }).last().fill(name);
  await page.locator('#project-dialog .pd-create').click();
}

async function create(page: Page, name: string): Promise<void> {
  await submitProject(page, name);
  await expect(titlebar(page).getByRole('button', { name, exact: true })).toHaveAttribute('aria-current', 'true');
}

test('режим заголовка меняет раскладку и сохраняется после перезапуска', async ({ page }) => {
  const board = await open(page, true);
  await expect(titlebar(page)).toBeVisible();
  expect((await page.locator('#main').boundingBox())!.y).toBe(40);
  expect((await page.locator('#topbar').boundingBox())!.y).toBe(52);
  await page.keyboard.press('Control+Comma');
  await page.locator('.sd-nav-item[data-section="experimental"]').click();
  const mode = page.getByLabel('Заголовок окна');
  await expect(mode).toHaveValue('always');
  await mode.selectOption('auto');
  await page.keyboard.press('Escape');
  expect((await page.locator('#main').boundingBox())!.y).toBe(0);
  await page.mouse.move(500, 300);
  await expect(titlebar(page).locator('.desktop-titlebar-content')).toBeHidden();
  await page.mouse.move(500, 4);
  await expect(titlebar(page).locator('.desktop-titlebar-content')).toBeVisible();
  await page.mouse.move(500, 100);
  await expect(titlebar(page).locator('.desktop-titlebar-content')).toBeHidden();
  await page.reload();
  await board.ready();
  await expect(titlebar(page)).toHaveAttribute('data-autohide', '');
  expect((await page.locator('#topbar').boundingBox())!.y).toBe(12);
});

test('вкладки сохраняют порядок, переключают проект и закрываются с клавиатуры', async ({ page }) => {
  const board = await open(page, true);
  await page.setViewportSize({ width: 960, height: 600 });
  await expect(tabs(page)).toHaveCount(1);
  await create(page, 'Доска два');
  await create(page, 'Доска три');
  await expect(tabs(page)).toHaveCount(3);
  await tabs(page).nth(1).click();
  await expect(page.locator('#project-name')).toHaveValue('Доска два');
  await page.reload();
  await board.ready();
  await expect(tabs(page).nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(tabs(page).nth(2)).toHaveAttribute('aria-label', 'Доска три');

  const firstTab = tabs(page).first();
  const closeItem = menu(page).getByRole('menuitem', { name: 'Закрыть', exact: true });
  await firstTab.click({ button: 'right' });
  await expect(closeItem).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(firstTab).toBeFocused();

  await firstTab.click({ button: 'right' });
  await expect(closeItem).toBeFocused();
  await titlebar(page).getByRole('button', { name: 'Свернуть окно' }).click();
  await expect(menu(page)).toHaveCount(0);

  await firstTab.press('Shift+F10');
  await expect(closeItem).toBeFocused();
  await page.keyboard.press('End');
  await expect(menu(page).getByRole('menuitem', { name: 'Закрыть справа' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(tabs(page)).toHaveCount(1);
  await expect(tabs(page).first()).toHaveAttribute('aria-current', 'true');
  await titlebar(page)
    .getByRole('button', { name: /^Закрыть вкладку/ })
    .click();
  await expect(page.locator('#home')).toBeVisible();
  expect((await page.locator('#home').boundingBox())!.y).toBe(40);
  await expect(tabs(page)).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#home')).toBeVisible();
  await expect(tabs(page)).toHaveCount(0);
  await titlebar(page).getByRole('button', { name: 'Добавить вкладку' }).click();
  await menu(page).getByRole('menuitem', { name: 'Доска три' }).click();
  await expect(tabs(page)).toHaveCount(1);
  await expect(tabs(page).first()).toHaveAttribute('aria-label', 'Доска три');
  await titlebar(page).getByRole('button', { name: 'Домой' }).click();
  await expect(page.locator('#home')).toBeVisible();
  await expect(tabs(page).first()).toBeVisible();
});

test('в браузере заголовок и его настройка скрыты', async ({ page }) => {
  await open(page, false);
  await expect(titlebar(page)).toBeHidden();
  expect((await page.locator('#topbar').boundingBox())!.y).toBe(12);
  await page.keyboard.press('Control+Comma');
  await page.locator('.sd-nav-item[data-section="experimental"]').click();
  await expect(page.getByLabel('Заголовок окна')).toHaveCount(0);
});

async function mockStorage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type SavedProject = { id: string; name: string; createdAt: number; updatedAt: number; pages: unknown[] };
    const projects = new Map<string, SavedProject>();
    const desktop = window as Window & { doskaAPI?: unknown; holdWrite?: boolean; finishWrite?: () => void };
    desktop.doskaAPI = {
      list: async () => [...projects.values()].map(({ pages, ...meta }) => ({ ...meta, pageCount: pages.length })),
      load: async (id: string) => projects.get(id) ?? null,
      save: async (project: SavedProject) => {
        const snapshot = structuredClone(project);
        if (desktop.holdWrite) {
          desktop.holdWrite = false;
          await new Promise<void>((resolve) => {
            desktop.finishWrite = resolve;
          });
        }
        projects.set(project.id, snapshot);
      },
      remove: async (id: string) => {
        projects.delete(id);
      },
      exportPng: async () => false,
      pickPdf: async () => null,
      pickImage: async () => null,
    };
  });
}

test('создание проекта через плюс сохраняет штрих на прежней доске во время записи', async ({ page }) => {
  await mockStorage(page);
  const board = await open(page, true);
  await create(page, 'Доска два');
  await board.tool('p');
  await page.evaluate(() => {
    (window as Window & { holdWrite?: boolean }).holdWrite = true;
  });
  await submitProject(page, 'Доска три');
  await page.waitForFunction(() => !!(window as Window & { finishWrite?: () => void }).finishWrite);
  await board.drag([
    { x: 220, y: 180 },
    { x: 320, y: 210 },
  ]);
  expect(await board.elements()).toHaveLength(1);
  await page.evaluate(() => (window as Window & { finishWrite?: () => void }).finishWrite?.());
  await expect(tabs(page).nth(2)).toHaveAttribute('aria-current', 'true');
  await tabs(page).nth(1).click();
  await expect(tabs(page).nth(1)).toHaveAttribute('aria-current', 'true');
  expect(await board.elements()).toHaveLength(1);
});

test('при смене вкладки сохраняются правки, сделанные во время записи проекта', async ({ page }) => {
  await mockStorage(page);
  const board = await open(page, true);
  await create(page, 'Доска два');
  await board.tool('p');
  await page.evaluate(() => {
    (window as Window & { holdWrite?: boolean }).holdWrite = true;
  });
  await board.drag([
    { x: 220, y: 180 },
    { x: 320, y: 210 },
  ]);
  await tabs(page).first().click();
  await page.waitForFunction(() => !!(window as Window & { finishWrite?: () => void }).finishWrite);
  await expect(tabs(page).nth(1)).toHaveAttribute('aria-current', 'true');
  await board.drag([
    { x: 220, y: 280 },
    { x: 320, y: 310 },
  ]);
  await page.evaluate(() => (window as Window & { finishWrite?: () => void }).finishWrite?.());
  await expect(tabs(page).first()).toHaveAttribute('aria-current', 'true');
  await tabs(page).nth(1).click();
  await expect(tabs(page).nth(1)).toHaveAttribute('aria-current', 'true');
  expect(await board.elements()).toHaveLength(2);
});
