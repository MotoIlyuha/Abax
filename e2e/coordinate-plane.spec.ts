import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { Board } from './fixtures';
import type { CoordinatePlaneEl } from '../src/types';
import { boardToMath, mathToBoard } from '../src/coordinate-plane';

const tool = (page: Page) => page.locator('#toolbar [data-tool="coordinatePlane"]');
const settings = (page: Page) => page.getByRole('dialog', { name: 'Настройки координатной плоскости' });
const controls = (page: Page) => page.locator('.plane-trigger');

async function planes(board: Board): Promise<CoordinatePlaneEl[]> {
  return (await board.elements()).filter((el) => el.type === 'coordinatePlane') as CoordinatePlaneEl[];
}

async function openBoard(page: Page, enabled = true): Promise<Board> {
  await page.addInitScript((includePlane) => {
    localStorage.setItem('abax.tips-disabled', '1');
    if (!localStorage.getItem('doska.professional-tools.')) {
      const tools = ['solids', 'formulas', ...(includePlane ? ['coordinate-plane'] : [])];
      localStorage.setItem(
        'doska.professional-tools.',
        JSON.stringify({ preferences: { subjects: ['math'], tools }, pending: false }),
      );
    }
  }, enabled);
  const board = new Board(page);
  await board.open('/', 'select');
  return board;
}

async function setNumber(menu: ReturnType<typeof settings>, name: string, value: string): Promise<void> {
  const control = menu.getByRole('spinbutton', { name, exact: true });
  await control.fill(value);
  await control.press('Enter');
}

test('клик и протягивание создают независимые КП; рамка, привязка и история работают как у объектов', async ({
  page,
}) => {
  const board = await openBoard(page);
  await tool(page).click();
  await board.click({ x: 400, y: 380 });
  await tool(page).click();
  await board.drag([
    { x: 990, y: 535 },
    { x: 630, y: 260 },
  ]);
  const [first, second] = await planes(board);
  expect(first).toMatchObject({ x: 220, y: 240, w: 360, h: 280 });
  expect(second).toMatchObject({ x: 630, y: 260, w: 360, h: 275 });
  expect(second.id).not.toBe(first.id);
  await expect(controls(page)).toHaveCount(2);

  await board.drag([
    { x: 630, y: 535 },
    { x: 610, y: 560 },
  ]);
  const resized = (await planes(board))[1];
  expect(resized).toMatchObject({ x: 610, y: 260, w: 380, h: 300 });
  const origin = mathToBoard(second, { x: 0, y: 0 });
  expect(mathToBoard(resized, { x: 0, y: 0 })).toEqual(origin);
  expect(resized.settings.scaleX).toBe(second.settings.scaleX);
  await page.keyboard.press('Control+z');
  expect((await planes(board))[1]).toEqual(second);
  await page.keyboard.press('Control+y');
  expect((await planes(board))[1]).toEqual(resized);

  await board.toggleInteraction('Привязка к сетке');
  await board.drag([
    { x: 725, y: 445 },
    { x: 747, y: 454 },
  ]);
  const moved = (await planes(board))[1];
  expect(moved.x).not.toBe(resized.x);
  expect(moved.x % 40).toBe(0);
  expect(moved.y % 40).toBe(0);
  expect(moved.settings).toEqual(resized.settings);
  expect((await planes(board))[0]).toEqual(first);
  await page.keyboard.press('Control+d');
  expect((await planes(board))[2].settings).toEqual(moved.settings);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect.poll(async () => (await planes(board)).length).toBe(4);
  expect((await planes(board))[3].settings).toEqual(moved.settings);
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await planes(board)).length).toBe(3);
});

test('настройки, локальные жесты и экспорт переживают сохранение, даже когда инструмент скрыт', async ({ page }) => {
  const board = await openBoard(page, false);
  await expect(tool(page)).toHaveCount(0);
  await page.locator('#btn-more-tools').click();
  const toggle = page.getByRole('switch', { name: 'Координатная плоскость' });
  await toggle.check();
  await page.locator('#btn-more-tools').click();
  await tool(page).click();
  await board.click({ x: 580, y: 440 });
  const [original] = await planes(board);

  await controls(page).click();
  const menu = settings(page);
  await expect(menu).toBeVisible();
  await setNumber(menu, 'Масштаб X', '60');
  await expect(menu.getByRole('spinbutton', { name: 'Масштаб Y' })).toHaveValue('60');
  await menu.getByRole('checkbox', { name: 'Связать масштабы X и Y' }).uncheck();
  await setNumber(menu, 'Масштаб Y', '30');
  await setNumber(menu, 'Шаг сетки', '0');
  await expect(menu.getByRole('spinbutton', { name: 'Шаг сетки' })).toHaveValue('1');
  await setNumber(menu, 'Шаг сетки', '0.5');
  await setNumber(menu, 'Шаг делений', '2');
  await menu.getByRole('checkbox', { name: 'Сетка', exact: true }).uncheck();
  await menu.getByRole('checkbox', { name: 'Оси', exact: true }).uncheck();
  await menu.getByRole('checkbox', { name: 'Числа' }).uncheck();
  await menu.getByRole('checkbox', { name: 'Стрелки' }).uncheck();
  await menu.getByRole('tab', { name: 'Оформление' }).click();
  await setNumber(menu, 'Толщина осей', '2');
  await setNumber(menu, 'Непрозрачность, %', '45');
  await menu.getByLabel('Цвет фона КП').fill('#192a3c');
  await menu.getByRole('button', { name: 'Заблокировать', exact: true }).click();
  await expect(menu.getByRole('button', { name: 'Сбросить' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  const [locked] = await planes(board);
  expect(locked).toMatchObject({
    locked: true,
    settings: {
      scaleX: 60,
      scaleY: 30,
      gridStep: 0.5,
      labelStep: 2,
      showGrid: false,
      showAxes: false,
      showLabels: false,
      showArrows: false,
      axisWidth: 2,
      gridOpacity: 0.45,
      backgroundColor: '#192a3c',
    },
  });
  await board.drag([
    { x: 580, y: 440 },
    { x: 615, y: 470 },
  ]);
  await page.keyboard.press('Delete');
  expect((await planes(board))[0]).toEqual(locked);
  await controls(page).click();
  await menu.getByRole('button', { name: 'Разблокировать' }).click();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await board.tool('p');
  const before = (await planes(board))[0];
  const camera = (await board.state()).camera;
  const point = { x: 520, y: 400 };
  await board.move(point);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -170);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await planes(board))[0].settings.scaleX).toBeGreaterThan(60);
  const zoomed = (await planes(board))[0];
  expect(zoomed.settings.scaleX / zoomed.settings.scaleY).toBeCloseTo(2);
  expect(boardToMath(zoomed, point).x).toBeCloseTo(boardToMath(before, point).x);
  expect(boardToMath(zoomed, point).y).toBeCloseTo(boardToMath(before, point).y);
  expect((await board.state()).camera).toEqual(camera);

  await page.mouse.down({ button: 'middle' });
  const end = await board.screen({ x: point.x + 30, y: point.y + 20 });
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  const panned = (await planes(board))[0];
  expect(panned.settings.originX).toBeCloseTo(zoomed.settings.originX + 30);
  expect(panned.settings.originY).toBeCloseTo(zoomed.settings.originY + 20);
  expect((await board.state()).camera).toEqual(camera);
  await page.keyboard.press('Control+z');
  expect((await planes(board))[0]).toEqual(zoomed);
  await page.keyboard.press('Control+y');
  expect((await planes(board))[0]).toEqual(panned);

  await page.locator('#zoom-in').click();
  await board.settleCamera();
  expect((await board.state()).camera.zoom).toBeGreaterThan(camera.zoom);
  expect((await planes(board))[0]).toEqual(panned);
  await board.drag([
    { x: 530, y: 400 },
    { x: 610, y: 460 },
  ]);
  expect(await board.count('stroke')).toBe(1);
  const ink = (await board.elements()).find((el) => el.type === 'stroke');
  expect(ink?.baseId ?? null).toBeNull();

  await page.locator('#btn-more-tools').click();
  await toggle.uncheck();
  await expect(tool(page)).toHaveCount(0);
  await page.locator('#btn-more-tools').click();
  await expect(controls(page)).toHaveCount(1);
  const oldId = (await board.state()).project.id;
  await board.saved();
  await page.reload();
  await board.ready();
  await expect(tool(page)).toHaveCount(0);
  expect((await planes(board))[0]).toEqual(panned);
  const png = page.waitForEvent('download');
  await board.exportPng();
  const image = await png;
  expect(image.suggestedFilename()).toMatch(/\.png$/);
  const base64 = (await readFile((await image.path())!)).toString('base64');
  const pixel = await page.evaluate(async (data) => {
    const preview = new Image();
    preview.src = `data:image/png;base64,${data}`;
    await preview.decode();
    const canvas = document.createElement('canvas');
    canvas.width = preview.naturalWidth;
    canvas.height = preview.naturalHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(preview, 0, 0);
    return [...ctx.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 5), 1, 1).data];
  }, base64);
  expect(pixel).toEqual([25, 42, 60, 255]);
  const projectDownload = page.waitForEvent('download');
  await page.locator('#btn-export').click();
  await page.locator('#export-menu [data-action="project"]').click();
  const json = await projectDownload;
  expect(json.suggestedFilename()).toMatch(/\.json$/);
  const path = test.info().outputPath(json.suggestedFilename());
  await json.saveAs(path);
  await page.locator('#btn-help').click();
  await page.locator('#side-panel .sp-mode').click();
  await page.locator('.ss-menu [data-value="import"]').click();
  const file = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Файл проекта/ }).click();
  await (await file).setFiles(path);
  await expect.poll(async () => (await board.state()).project.id).not.toBe(oldId);
  expect((await planes(board))[0]).toEqual(panned);
  if (await page.locator('#side-panel').isVisible()) await page.locator('#side-panel-close').click();

  await controls(page).click();
  await settings(page).getByRole('button', { name: 'Сбросить', exact: true }).click();
  expect((await planes(board))[0].settings).toEqual(original.settings);
});

test('фон страницы, группировка, слои и копирование на другую страницу остаются независимыми от КП', async ({
  page,
}) => {
  const board = await openBoard(page);
  await board.grid('coord');
  await tool(page).click();
  await board.click({ x: 375, y: 380 });
  await tool(page).click();
  await board.click({ x: 700, y: 380 });
  const [first, second] = await planes(board);

  await controls(page).nth(1).click();
  await settings(page).getByRole('checkbox', { name: 'Числа' }).uncheck();
  await page.keyboard.press('Escape');
  const modified = (await planes(board))[1];
  expect(modified.settings.showLabels).toBe(false);
  expect((await board.state()).grid).toBe('coord');
  await page.locator('#view-grid-icon').click();
  await expect(page.locator('#view-menu .grid-switch input')).toBeChecked();
  await page.locator('#view-menu .grid-switch input').uncheck();
  await page.keyboard.press('Escape');
  expect((await planes(board))[0]).toEqual(first);
  expect((await planes(board))[1]).toEqual(modified);

  await board.quickMenu.getByRole('button', { name: /Ниже на слой/ }).click();
  await expect.poll(async () => (await planes(board)).map((plane) => plane.id)).toEqual([second.id, first.id]);
  await board.click({ x: 375, y: 380 }, { modifiers: ['Shift'] });
  await page.keyboard.press('Control+g');
  const grouped = await planes(board);
  expect(grouped[0].groupId).toBeTruthy();
  expect(grouped[0].groupId).toBe(grouped[1].groupId);
  await page.keyboard.press('Control+c');
  const pageId = (await board.state()).pageId;
  await board.addPage();
  await expect.poll(async () => (await board.state()).pageId).not.toBe(pageId);
  await page.keyboard.press('Control+v');
  await expect.poll(async () => (await planes(board)).length).toBe(2);
  const copied = await planes(board);
  expect(copied.map((plane) => plane.settings)).toEqual(grouped.map((plane) => plane.settings));
  expect(copied[0].groupId).toBe(copied[1].groupId);
  expect(copied[0].groupId).not.toBe(grouped[0].groupId);
  expect((await board.state()).project.pages.map((item) => item.count)).toEqual([2, 2]);
});

test.describe('сенсорный экран', () => {
  test.use({ hasTouch: true, deviceScaleFactor: 2, viewport: { width: 820, height: 800 } });

  test('два пальца меняют масштаб и центр КП без изменения камеры', async ({ page, context }) => {
    const board = await openBoard(page);
    await tool(page).tap();
    const at = await board.screen({ x: 465, y: 385 });
    await page.touchscreen.tap(at.x, at.y);
    const [plane] = await planes(board);
    const camera = (await board.state()).camera;
    await board.tool('p');
    const session = await context.newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: at.x - 45, y: at.y, id: 1 },
        { x: at.x + 45, y: at.y, id: 2 },
      ],
    });
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: at.x - 62, y: at.y + 20, id: 1 },
        { x: at.x + 92, y: at.y + 20, id: 2 },
      ],
    });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const [after] = await planes(board);
    expect(after.settings.scaleX).toBeGreaterThan(plane.settings.scaleX);
    expect(after.settings.originX).toBeCloseTo(plane.settings.originX + 15);
    expect(after.settings.originY).toBeCloseTo(plane.settings.originY + 20);
    expect((await board.state()).camera).toEqual(camera);
    expect(await board.count('stroke')).toBe(0);

    await controls(page).tap();
    await expect(settings(page)).toBeVisible();
    await expect.poll(() => settings(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(settings(page)).toBeHidden();

    await board.tool('h');
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: at.x, y: at.y, id: 3 }],
    });
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: at.x + 25, y: at.y + 40, id: 3 }],
    });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const [pan] = await planes(board);
    expect(pan.settings.scaleX).toBe(after.settings.scaleX);
    expect(pan.settings.originX).toBeCloseTo(after.settings.originX + 25);
    expect(pan.settings.originY).toBeCloseTo(after.settings.originY + 40);
    expect((await board.state()).camera).toEqual(camera);
  });
});
