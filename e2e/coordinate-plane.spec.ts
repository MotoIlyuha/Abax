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

test('кнопки вида КП появляются при наведении без выделения, сброс сохраняет оформление', async ({ page }) => {
  const board = await openBoard(page);
  const center = { x: 620, y: 430 };
  await tool(page).click();
  await board.click(center);
  const [original] = await planes(board);
  const view = page.locator('.plane-view');
  const graph = page.locator('.plane-graph-trigger');
  const lock = page.locator('.plane-lock');
  const settingsButton = controls(page);
  const planeControls = [graph, view, lock, settingsButton];
  for (const control of planeControls) await expect(control).toHaveCSS('opacity', '1');
  await expect(view.getByRole('button')).toHaveCount(3);
  await expect(view.getByRole('button', { name: 'Уменьшить масштаб' })).toHaveAttribute('title', 'Уменьшить масштаб');
  await expect(view.getByRole('button', { name: 'Увеличить масштаб' })).toHaveAttribute('title', 'Увеличить масштаб');
  expect((await graph.boundingBox())!.x).toBeLessThan((await view.boundingBox())!.x);
  expect((await graph.boundingBox())!.y).toBe((await view.boundingBox())!.y);

  await board.move({ x: 1000, y: 680 });
  expect((await board.state()).selection).toContain(original.id);
  for (const control of planeControls) await expect(control).toHaveCSS('opacity', '0');
  await board.move(center);
  await expect(view).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  expect((await board.state()).selection).not.toContain(original.id);
  for (const control of planeControls) await expect(control).toHaveCSS('opacity', '1');
  await board.move({ x: 1000, y: 680 });
  for (const control of planeControls) await expect(control).toHaveCSS('opacity', '0');
  await board.move(center);

  await graph.click();
  const graphs = page.getByRole('dialog', { name: 'Графики', exact: true });
  await graphs.hover();
  await expect(graph).toHaveCSS('opacity', '0');
  await expect(graphs).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(board.canvas).toBeFocused();
  await board.move(center);
  await settingsButton.click();
  await settings(page).getByRole('button', { name: 'Связать масштабы X и Y', pressed: true }).click();
  await setNumber(settings(page), 'Масштаб Y', '30');
  await setNumber(settings(page), 'Шаг сетки', '2');
  await page.keyboard.press('Escape');
  await board.move(center);
  await view.getByRole('button', { name: 'Увеличить масштаб' }).click();
  expect((await planes(board))[0].settings).toMatchObject({ scaleX: 48, scaleY: 36 });
  await view.getByRole('button', { name: 'Уменьшить масштаб' }).click();
  expect((await planes(board))[0].settings).toMatchObject({ scaleX: 40, scaleY: 30 });
  await board.move({ x: center.x + 45, y: center.y + 35 });
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await planes(board))[0].settings.originX).not.toBe(original.settings.originX);
  const [beforeReset] = await planes(board);
  await view.getByRole('button', { name: 'Сброс' }).click();
  expect((await planes(board))[0]).toEqual({
    ...original,
    settings: { ...original.settings, linkedScales: false, gridStep: 2 },
  });
  await page.keyboard.press('Control+z');
  expect((await planes(board))[0]).toEqual(beforeReset);
});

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
  await page.getByRole('button', { name: 'Добавить «Координатная плоскость»' }).click();
  await page.locator('#btn-more-tools').click();
  await tool(page).click();
  await board.click({ x: 580, y: 440 });
  const [original] = await planes(board);

  await controls(page).click();
  const menu = settings(page);
  await expect(menu).toBeVisible();
  await expect(menu.locator('.number-input-prefix:visible')).toHaveText(['X', 'Y']);
  await expect(menu.getByRole('spinbutton')).toHaveCount(4);
  await setNumber(menu, 'Масштаб X', '59,65');
  const scaleX = menu.getByRole('spinbutton', { name: 'Масштаб X' });
  const scaleY = menu.getByRole('spinbutton', { name: 'Масштаб Y' });
  await expect(scaleY).toHaveValue('59,7');
  await scaleX.press('ArrowUp');
  await expect(scaleY).toHaveValue('60,2');
  expect((await planes(board))[0].settings).toMatchObject({ scaleX: 60.2, scaleY: 60.2 });
  await setNumber(menu, 'Масштаб X', '60');
  await expect(menu.getByRole('spinbutton', { name: 'Масштаб Y' })).toHaveValue('60');
  await menu.getByRole('button', { name: 'Связать масштабы X и Y', pressed: true }).click();
  await setNumber(menu, 'Масштаб Y', '30');
  const gridStep = menu.getByRole('spinbutton', { name: 'Шаг сетки' });
  const labelStep = menu.getByRole('spinbutton', { name: 'Шаг делений' });
  await expect(gridStep).toHaveAttribute('aria-valuemin', '0.25');
  await expect(labelStep).toHaveAttribute('aria-valuemin', '0.25');
  await setNumber(menu, 'Шаг сетки', '0.25');
  await gridStep.press('ArrowDown');
  await expect(gridStep).toHaveValue('0,25');
  await gridStep.press('ArrowUp');
  await expect(gridStep).toHaveValue('0,5');
  await setNumber(menu, 'Шаг делений', '2');
  await labelStep.press('ArrowUp');
  await menu.getByRole('switch', { name: 'Сетка', exact: true }).uncheck();
  await menu.getByRole('switch', { name: 'Оси', exact: true }).uncheck();
  await menu.getByRole('switch', { name: 'Числа' }).uncheck();
  await menu.getByRole('switch', { name: 'Стрелки' }).uncheck();
  await menu.getByRole('tab', { name: 'Оформление' }).click();
  await expect(menu.getByRole('spinbutton')).toHaveCount(3);
  await setNumber(menu, 'Толщина осей', '2');
  await setNumber(menu, 'Непрозрачность, %', '45');
  for (const [group, swatch] of [
    ['Цвет осей', 'Синий'],
    ['Цвет сетки', 'Голубой'],
    ['Цвет фона КП', 'Серо-голубой'],
  ] as const) {
    const palette = menu.getByRole('group', { name: group, exact: true });
    await expect(palette.getByRole('button')).toHaveCount(12);
    await palette.getByRole('button', { name: swatch, exact: true }).click();
    await expect(palette.getByRole('button', { name: swatch, exact: true, pressed: true })).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await board.move({ x: 580, y: 440 });
  await page.getByRole('button', { name: 'Заблокировать', exact: true }).click();
  const [locked] = await planes(board);
  expect(locked).toMatchObject({
    locked: true,
    settings: {
      scaleX: 60,
      scaleY: 30,
      gridStep: 0.5,
      labelStep: 2.25,
      showGrid: false,
      showAxes: false,
      showLabels: false,
      showArrows: false,
      axisWidth: 2,
      gridOpacity: 0.45,
      axisColor: '#244dac',
      gridColor: '#b4c9e5',
      backgroundColor: '#eaf0f6',
    },
  });
  await board.drag([
    { x: 580, y: 440 },
    { x: 615, y: 470 },
  ]);
  await page.keyboard.press('Delete');
  expect((await planes(board))[0]).toEqual(locked);
  await page.getByRole('button', { name: 'Разблокировать' }).click();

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
  expect(ink?.planeId).toBe(panned.id);

  await page.locator('#btn-more-tools').click();
  await page.getByRole('button', { name: 'Убрать «Координатная плоскость»' }).click();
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
  expect(pixel).toEqual([234, 240, 246, 255]);
  const projectDownload = page.waitForEvent('download');
  await page.locator('#btn-export').click();
  await page.locator('#export-menu [data-action="project"]').click();
  const json = await projectDownload;
  expect(json.suggestedFilename()).toMatch(/\.json$/);
  const path = test.info().outputPath(json.suggestedFilename());
  await json.saveAs(path);
  await page.locator('#btn-help').click();
  await page.locator('#help-menu').getByRole('button', { name: 'Справка' }).click();
  await page.locator('#side-panel .sp-mode').click();
  await page.locator('.ss-menu [data-value="import"]').click();
  const file = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Файл проекта/ }).click();
  await (await file).setFiles(path);
  await expect.poll(async () => (await board.state()).project.id).not.toBe(oldId);
  expect((await planes(board))[0]).toEqual(panned);
  if (await page.locator('#side-panel').isVisible()) await page.locator('#side-panel-close').click();

  await board.tool('v');
  await board.click({ x: panned.x + 100, y: panned.y + 80 });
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
  await settings(page).getByRole('switch', { name: 'Числа' }).uncheck();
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

test('Палитра меняет только рамку, а шестерёнка появляется при наведении', async ({ page }) => {
  const board = await openBoard(page);
  await tool(page).click();
  await board.click({ x: 470, y: 440 });
  const [plane] = await planes(board);
  await board.quickMenu.locator('[data-ctx="style"]').click();
  const style = page.locator('.ctx-panel[data-kind="style"]');
  await style.locator('.ctx-swatches:not(.custom) [data-c="#ff6464"]').click();
  const track = (await style.locator('.qs-track').boundingBox())!;
  await page.mouse.click(track.x + track.width - 1, track.y + track.height / 2);
  expect((await planes(board))[0]).toMatchObject({ color: '#ff6464', settings: plane.settings });
  expect((await planes(board))[0].width).toBeGreaterThan(13);
  await style.getByRole('button', { name: 'Убрать рамку' }).click();
  expect((await planes(board))[0]).toEqual(plane);
  await board.click({ x: 950, y: 660 });
  await expect(controls(page)).toHaveCSS('pointer-events', 'none');
  await board.move({ x: 470, y: 440 });
  await expect(controls(page)).toHaveCSS('pointer-events', 'auto');
  await controls(page).click();
  const menu = settings(page);
  await expect(menu).toBeVisible();
  await expect
    .poll(async () => (await menu.boundingBox())!.x > (await controls(page).boundingBox())!.x + 32)
    .toBe(true);
});

test('штрих и фигура сохраняют принадлежность, а рамка горит до конца рисования', async ({ page }) => {
  const board = await openBoard(page);
  await tool(page).click();
  await board.click({ x: 560, y: 400 });
  const [plane] = await planes(board);
  await board.tool('p');
  await page.evaluate(() => {
    const canvas = document.getElementById('board') as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    const original = ctx.strokeRect.bind(ctx);
    ctx.strokeRect = (x, y, w, h) => {
      if (ctx.strokeStyle === '#3273f5' && ctx.getLineDash().length === 0 && w === 360 && h === 280) {
        canvas.dataset.planeOutline = String(Number(canvas.dataset.planeOutline ?? '0') + 1);
      }
      original(x, y, w, h);
    };
  });
  await board.move({ x: 560, y: 400 });
  await page.mouse.down();
  await board.move({ x: 820, y: 400 }, 6);
  await expect(board.canvas).toHaveAttribute('data-plane-outline', /[1-9]/);
  await page.mouse.up();
  await board.drag([
    { x: 820, y: 450 },
    { x: 575, y: 450 },
  ]);
  await board.tool('r');
  await board.drag([
    { x: 450, y: 320 },
    { x: 520, y: 380 },
  ]);
  const initial = await board.elements();
  expect(initial.map((el) => el.planeId ?? null)).toEqual([null, plane.id, null, plane.id]);
  const pen = initial[1];
  expect(pen.pts.at(-1).x).toBeGreaterThan(plane.w / 2 / plane.settings.scaleX);

  const inkAt = (x: number, y: number) =>
    board.canvas.evaluate(
      (el: HTMLCanvasElement, point) => {
        const data = el
          .getContext('2d')!
          .getImageData(point.x * devicePixelRatio, point.y * devicePixelRatio, 1, 1).data;
        return data[0] < 80 && data[1] < 100 && data[2] < 120;
      },
      { x, y },
    );
  const outside = await board.screen({ x: 780, y: 400 });
  expect(await inkAt(outside.x, outside.y)).toBe(false);
  await board.click({ x: 650, y: 475 });
  await board.drag([
    { x: 740, y: 540 },
    { x: 810, y: 540 },
  ]);
  await expect.poll(() => inkAt(outside.x, outside.y)).toBe(true);
  expect((await board.elements())[1]).toEqual(pen);
  await page.keyboard.press('Control+z');
  await expect.poll(() => inkAt(outside.x, outside.y)).toBe(false);

  await board.click({ x: 650, y: 475 });
  await page.keyboard.press('Control+d');
  const duplicated = await board.elements();
  const copy = duplicated.find((el) => el.type === 'coordinatePlane' && el.id !== plane.id)!;
  expect(duplicated.filter((el) => el.planeId === copy.id).map((el) => el.type)).toEqual(['stroke', 'shape']);
  await page.keyboard.press('Delete');
  expect((await board.elements()).filter((el) => el.planeId === copy.id)).toHaveLength(0);
  await page.keyboard.press('Control+z');
  expect(await board.elements()).toEqual(duplicated);

  await board.tool('p');
  await board.move({ x: 420, y: 465 });
  await page.mouse.down();
  await board.move({ x: 530, y: 500 }, 12);
  await expect
    .poll(async () => (await board.elements()).at(-1))
    .toMatchObject({ type: 'shape', shape: 'line', planeId: copy.id });
  await page.mouse.up();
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

    await board.tool('v');
    await page.touchscreen.tap(at.x, at.y);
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
