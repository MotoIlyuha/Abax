import { expect, test } from './fixtures';
import type { Locator, Page } from '@playwright/test';

async function dragGrip(page: Page, grip: Locator, x: number, y: number): Promise<void> {
  if (await grip.evaluate((el) => el.classList.contains('shows-title'))) await grip.click();
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 7 });
  await page.mouse.up();
}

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

test('меню и панель стиля обходят кнопку и открытый список страниц при переключении', async ({ page }) => {
  await page.locator('#btn-pages').click();
  await expect(page.locator('#pages-dock')).toHaveClass(/open/);
  await page.keyboard.press('KeyB');
  await expect(page.locator('#pages-dock')).not.toHaveClass(/open/);
  await expect(page.locator('#pages-tray')).toBeHidden();

  await page.locator('#btn-shapes').click();
  await page.locator('.ctx-panel [data-shape="rect"]').click();
  const viewport = page.viewportSize()!;
  await page.mouse.move(220, viewport.height - 155);
  await page.mouse.down();
  await page.mouse.move(340, viewport.height - 90, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press('KeyV');
  await page.mouse.click(280, viewport.height - 120);
  const menu = page.locator('#quick-menu');
  const button = page.locator('#btn-pages');
  const tray = page.locator('#pages-tray');
  await expect(menu).toBeVisible();
  await expectNoOverlap(menu, button);
  await menu.locator('.qm-style').click();
  const panel = page.locator('.ctx-panel[data-kind="style"]');
  await expect(panel).toBeVisible();
  await button.click();
  await expect(page.locator('#pages-dock')).toHaveClass(/open/);
  if (!(await panel.isVisible())) await menu.locator('.qm-style').click();
  await expect(panel).toBeVisible();
  await expect
    .poll(async () => {
      const [a, b, c, d] = await Promise.all([
        menu.boundingBox(),
        panel.boundingBox(),
        button.boundingBox(),
        tray.boundingBox(),
      ]);
      return !!a && !!b && !!c && !!d && !overlaps(a, c) && !overlaps(a, d) && !overlaps(b, c) && !overlaps(b, d);
    })
    .toBe(true);
  await button.click();
  await expect(page.locator('#pages-dock')).not.toHaveClass(/open/);
  if (!(await panel.isVisible())) await menu.locator('.qm-style').click();
  await expect(panel).toBeVisible();
  await expect
    .poll(async () => {
      const [a, b, c] = await Promise.all([menu.boundingBox(), panel.boundingBox(), button.boundingBox()]);
      return !!a && !!b && !!c && !overlaps(a, c) && !overlaps(b, c);
    })
    .toBe(true);
});

test('меню и панель стиля обходят МВВ и помощь в правом нижнем углу', async ({ board, page }) => {
  await page.evaluate(() => sessionStorage.setItem('abax.tips-dismissed', '1'));
  await page.reload();
  await expect(page.locator('#board')).toBeVisible();
  await page.locator('#btn-shapes').click();
  await page.locator('.ctx-panel [data-shape="rect"]').click();
  const viewport = page.viewportSize()!;
  await page.mouse.move(viewport.width - 210, viewport.height - 155);
  await page.mouse.down();
  await page.mouse.move(viewport.width - 80, viewport.height - 88, { steps: 6 });
  await page.mouse.up();
  expect(await board.count('shape')).toBe(1);
  await page.keyboard.press('KeyV');
  await page.mouse.click(viewport.width - 145, viewport.height - 120);
  const menu = page.locator('#quick-menu');
  const bar = page.locator('#bottombar');
  await expect(menu).toBeVisible();
  await expectNoOverlap(menu, bar);
  await menu.locator('.qm-style').click();
  const panel = page.locator('.ctx-panel[data-kind="style"]');
  await expect(panel).toBeVisible();
  await expectNoOverlap(panel, bar);
});

test('откреплённая группа обходит страницы и правый нижний блок', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 510 });
  await page.locator('#btn-pages').click();
  await page.keyboard.press('KeyB');
  await expect(page.locator('#pages-tray')).toBeHidden();
  await page.locator('#btn-draw').click();
  const panel = page.locator('.ctx-panel[data-kind="shapes"]');
  const button = page.locator('#btn-pages');
  const grip = panel.locator('.panel-grip');
  await panel.locator('[data-preset="2"]').scrollIntoViewIfNeeded();
  await dragGrip(page, grip, 450, 300);
  await expect(panel).toHaveClass(/detached/);
  const target = (await button.boundingBox())!;
  await dragGrip(page, grip, target.x + target.width / 2, target.y + target.height / 2);
  await expect(panel).toHaveClass(/detached/);
  await expectNoOverlap(panel, button);
  await button.click();
  await expect(page.locator('#pages-dock')).toHaveClass(/open/);
  await expect
    .poll(async () => {
      const [a, b, c, d] = await Promise.all([
        panel.boundingBox(),
        button.boundingBox(),
        page.locator('#pages-tray').boundingBox(),
        page.locator('#bottombar').boundingBox(),
      ]);
      return !!a && !!b && !!c && !!d && !overlaps(a, b) && !overlaps(a, c) && !overlaps(a, d);
    })
    .toBe(true);
});
