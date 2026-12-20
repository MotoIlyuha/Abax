import { expect, test } from './fixtures';
import type { Locator } from '@playwright/test';

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

async function expectNoOverlap(panel: Locator, bar: Locator): Promise<void> {
  const a = (await panel.boundingBox())!;
  const b = (await bar.boundingBox())!;
  expect(a).toBeTruthy();
  expect(b).toBeTruthy();
  expect(overlaps(a, b)).toBe(false);
}

test('меню выделения и панель стиля не пересекаются с topbar и левым toolbar', async ({ board, page }) => {
  // Рисуем прямоугольник в левом верхнем углу сразу под topbar и рядом с левым toolbar.
  await page.locator('#btn-shapes').click();
  await page.locator('.ctx-panel [data-shape="rect"]').click();
  await board.drag([
    { x: 90, y: 78 },
    { x: 180, y: 150 },
  ]);
  expect(await board.count('shape')).toBe(1);

  // Переключаемся на выбор и выделяем фигуру.
  await page.keyboard.press('KeyV');
  await board.click({ x: 135, y: 114 });

  const quickMenu = page.locator('#quick-menu');
  const topbar = page.locator('#topbar');
  const toolbar = page.locator('#toolbar');
  const tasksBtn = page.locator('#btn-tasks');
  await expect(quickMenu).toBeVisible();
  await expectNoOverlap(quickMenu, topbar);
  await expectNoOverlap(quickMenu, toolbar);
  if (await tasksBtn.isVisible()) await expectNoOverlap(quickMenu, tasksBtn);

  // Открываем плавающую панель стиля из контекстного меню выделения.
  await quickMenu.locator('.qm-style').click();
  const stylePanel = page.locator('.ctx-panel[data-kind="style"]');
  await expect(stylePanel).toBeVisible();
  await expectNoOverlap(stylePanel, topbar);
  await expectNoOverlap(stylePanel, toolbar);
  await expectNoOverlap(stylePanel, quickMenu);
  if (await tasksBtn.isVisible()) await expectNoOverlap(stylePanel, tasksBtn);
});

test('меню выделения и панель стиля обходят верхний toolbar', async ({ board, page }) => {
  await board.loadToolbarPosition('top');
  await page.locator('#btn-shapes').click();
  await page.locator('.ctx-panel [data-shape="rect"]').click();
  await board.drag([
    { x: 560, y: 130 },
    { x: 680, y: 210 },
  ]);
  expect(await board.count('shape')).toBe(1);

  await page.keyboard.press('KeyV');
  await board.click({ x: 620, y: 170 });

  const quickMenu = page.locator('#quick-menu');
  const topbar = page.locator('#topbar');
  const toolbar = page.locator('#toolbar');
  await expect(toolbar).toHaveAttribute('data-pos', 'top');
  await expect(quickMenu).toBeVisible();
  await expectNoOverlap(quickMenu, topbar);
  await expectNoOverlap(quickMenu, toolbar);

  await quickMenu.locator('.qm-style').click();
  const stylePanel = page.locator('.ctx-panel[data-kind="style"]');
  await expect(stylePanel).toBeVisible();
  await expectNoOverlap(stylePanel, topbar);
  await expectNoOverlap(stylePanel, toolbar);
  await expectNoOverlap(stylePanel, quickMenu);
});

test('меню выделения и панель стиля обходят правый toolbar', async ({ board, page }) => {
  await board.loadToolbarPosition('right');
  await page.locator('#btn-shapes').click();
  await page.locator('.ctx-panel [data-shape="rect"]').click();
  await board.drag([
    { x: 1220, y: 120 },
    { x: 1340, y: 200 },
  ]);
  expect(await board.count('shape')).toBe(1);

  await page.keyboard.press('KeyV');
  await board.click({ x: 1280, y: 160 });

  const quickMenu = page.locator('#quick-menu');
  const topbar = page.locator('#topbar');
  const toolbar = page.locator('#toolbar');
  await expect(toolbar).toHaveAttribute('data-pos', 'right');
  await expect(quickMenu).toBeVisible();
  await expectNoOverlap(quickMenu, topbar);
  await expectNoOverlap(quickMenu, toolbar);

  await quickMenu.locator('.qm-style').click();
  const stylePanel = page.locator('.ctx-panel[data-kind="style"]');
  await expect(stylePanel).toBeVisible();
  await expectNoOverlap(stylePanel, topbar);
  await expectNoOverlap(stylePanel, toolbar);
  await expectNoOverlap(stylePanel, quickMenu);
});
