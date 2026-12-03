import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { Board } from './fixtures';
import { mathToBoard } from '../src/coordinate-plane';
import type { CoordinatePlaneEl } from '../src/types';

const settings = (page: Page) => page.getByRole('dialog', { name: 'Настройки координатной плоскости' });
const panel = (page: Page) => page.getByRole('dialog', { name: 'Графики', exact: true });
const formula = (page: Page) => panel(page).locator('math-field');
const graphButton = (page: Page, id: string) => page.locator('.plane-graph-trigger[data-plane-id="' + id + '"]');

async function open(page: Page): Promise<Board> {
  await page.addInitScript(() => {
    localStorage.setItem('abax.tips-disabled', '1');
    localStorage.setItem(
      'doska.professional-tools.',
      JSON.stringify({
        preferences: { subjects: ['math'], tools: ['coordinate-plane'] },
        pending: false,
      }),
    );
  });
  const board = new Board(page);
  await board.open('/', 'select');
  return board;
}

async function planes(board: Board): Promise<CoordinatePlaneEl[]> {
  return (await board.elements()).filter((e) => e.type === 'coordinatePlane') as CoordinatePlaneEl[];
}

async function drawPlane(board: Board, x: number, y: number): Promise<CoordinatePlaneEl> {
  await board.page.locator('#toolbar [data-tool="coordinatePlane"]').click();
  await board.click({ x, y });
  return (await planes(board)).at(-1)!;
}

async function input(page: Page, latex: string): Promise<void> {
  await formula(page).evaluate((el, text) => {
    (el as HTMLElement & { value: string }).value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, latex);
}

async function add(page: Page, latex: string): Promise<void> {
  await panel(page).getByRole('button', { name: 'Добавить график' }).click();
  await input(page, latex);
  await panel(page).getByRole('button', { name: 'Сохранить' }).click();
  await expect(formula(page)).toHaveCount(0);
}

async function coloredAt(board: Board, point: { x: number; y: number }, hex: string): Promise<boolean> {
  const pos = await board.screen(point);
  return board.canvas.evaluate(
    (canvas, { pos, hex }) => {
      const cv = canvas as HTMLCanvasElement;
      const rect = cv.getBoundingClientRect();
      const dpr = cv.width / rect.width;
      const pixel = cv
        .getContext('2d')!
        .getImageData(Math.round((pos.x - rect.left) * dpr) - 2, Math.round((pos.y - rect.top) * dpr) - 2, 5, 5).data;
      const rgb = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
      for (let i = 0; i < pixel.length; i += 4) {
        if (rgb.every((v, j) => Math.abs(v - pixel[i + j]) < 22)) return true;
      }
      return false;
    },
    { pos, hex },
  );
}

test('черновик, проверка ввода, оформление, блокировка, история и перенос графиков', async ({ page }) => {
  const board = await open(page);
  const plane = await drawPlane(board, 460, 345);
  const trigger = graphButton(page, plane.id);
  const triggerPos = (await trigger.boundingBox())!;
  expect(triggerPos.y).toBeGreaterThan((await board.screen({ x: plane.x, y: plane.y + plane.h / 2 })).y);
  await trigger.click();
  await expect(panel(page)).toBeVisible();
  await expect
    .poll(async () => (await panel(page).boundingBox())!.y)
    .toBeGreaterThan(triggerPos.y + triggerPos.height - 2);
  await panel(page).getByRole('button', { name: 'Добавить график' }).click();
  await input(page, 'x^2+y^2=1');
  await expect(panel(page).getByText(/Введите явную функцию/)).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Сохранить' })).toBeDisabled();
  expect(await formula(page).evaluate((el) => (el as HTMLElement & { value: string }).value)).toBe('x^2+y^2=1');

  await input(page, 'y=x');
  await expect(panel(page).getByRole('button', { name: 'Сохранить' })).toBeEnabled();
  expect((await planes(board))[0].graphs).toBeUndefined();
  await expect.poll(() => coloredAt(board, mathToBoard(plane, { x: 1, y: 1 }), '#235ccc')).toBe(true);
  await formula(page).press('Enter');
  await expect(formula(page)).toHaveCount(0);
  await add(page, 'y=1/x');
  await expect(panel(page).getByRole('button', { name: 'Изменить формулу' })).toHaveCount(2);
  await expect(panel(page).locator('img')).toHaveCount(2);

  await trigger.click();
  await board.move({ x: 450, y: 335 });
  await page.getByRole('button', { name: 'Заблокировать', exact: true }).click();
  await board.move({ x: 450, y: 335 });
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -70);
  await page.keyboard.up('Control');
  await board.settleCamera();
  expect((await planes(board))[0].settings).toEqual(plane.settings);
  await trigger.click();
  await panel(page).getByRole('button', { name: 'Изменить формулу' }).first().click();
  await input(page, 'y=x^2-3');
  await panel(page).getByLabel('Цвет', { exact: true }).fill('#136c45');
  await panel(page).getByRole('spinbutton', { name: 'Толщина' }).fill('3');
  await panel(page).getByLabel('Линия').selectOption('dashed');
  await panel(page).getByRole('button', { name: 'Сохранить' }).click();
  const [locked] = await planes(board);
  expect(locked).toMatchObject({
    locked: true,
    settings: plane.settings,
    graphs: [{ latex: 'y=x^2-3', color: '#136c45', width: 3, style: 'dashed' }, { latex: 'y=1/x' }],
  });
  await panel(page).getByRole('button', { name: 'Скрыть график' }).first().click();
  expect((await planes(board))[0].graphs?.[0].visible).toBe(false);
  await panel(page).getByRole('button', { name: 'Показать график' }).click();
  await panel(page).getByRole('button', { name: 'Изменить формулу' }).last().click();
  await panel(page).getByRole('button', { name: 'Удалить график' }).click();
  await trigger.click();
  expect((await planes(board))[0].graphs).toHaveLength(1);
  await page.keyboard.press('Control+z');
  expect((await planes(board))[0].graphs).toEqual(locked.graphs);
  await page.keyboard.press('Control+y');
  expect((await planes(board))[0].graphs).toHaveLength(1);
  await page.keyboard.press('Control+z');

  await board.move({ x: 450, y: 335 });
  await page.getByRole('button', { name: 'Разблокировать' }).click();
  await board.tool('v');
  await board.click({ x: 445, y: 330 });
  await page.keyboard.press('Control+d');
  const copy = (await planes(board))[1];
  expect(copy.graphs?.map((g) => g.latex)).toEqual(locked.graphs?.map((g) => g.latex));
  expect(copy.graphs?.map((g) => g.id)).not.toEqual(locked.graphs?.map((g) => g.id));
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect.poll(async () => (await planes(board)).length).toBe(3);
  expect((await planes(board))[2].graphs?.map((g) => g.latex)).toEqual(copy.graphs?.map((g) => g.latex));
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await planes(board)).length).toBe(2);
  const from = { x: copy.x + copy.w / 2, y: copy.y + copy.h / 2 };
  await page.keyboard.down('Alt');
  await board.drag([from, { x: from.x + 365, y: from.y + 55 }]);
  await page.keyboard.up('Alt');
  const movedCopy = (await planes(board))[2];
  expect(movedCopy.graphs?.map((g) => g.latex)).toEqual(copy.graphs?.map((g) => g.latex));
  expect(movedCopy.graphs?.map((g) => g.id)).not.toEqual(copy.graphs?.map((g) => g.id));
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await planes(board)).length).toBe(2);

  await board.saved();
  const before = await planes(board);
  await page.reload();
  await board.ready();
  expect(await planes(board)).toEqual(before);
  const output = page.waitForEvent('download');
  await page.locator('#btn-export').click();
  await page.locator('#export-menu [data-action="project"]').click();
  const downloaded = await output;
  const json = JSON.parse(await readFile((await downloaded.path())!, 'utf8'));
  expect(json.pages[0].elements.filter((el: Record<string, unknown>) => el.type === 'coordinatePlane')).toEqual(before);
  expect(
    Object.keys(json.pages[0].elements.find((el: CoordinatePlaneEl) => el.type === 'coordinatePlane').graphs[0]).sort(),
  ).toEqual(['color', 'id', 'latex', 'style', 'visible', 'width']);
});

test('несколько КП, разрывы, различные масштабы осей, рисование и PNG', async ({ page }, info) => {
  const board = await open(page);
  const first = await drawPlane(board, 298, 271);
  const second = await drawPlane(board, 728, 271);
  const third = await drawPlane(board, 1095, 541);
  for (const [plane, expressions] of [
    [first, ['y=1/x', 'y=\\sqrt{x}']],
    [second, ['y=\\tan(x)', 'y=\\sin(x)']],
    [third, ['f(x)=x^2-3', 'y=2^x']],
  ] as const) {
    await board.move({ x: plane.x + plane.w / 2, y: plane.y + plane.h / 2 });
    await graphButton(page, plane.id).click();
    for (const latex of expressions) await add(page, latex);
    await expect.poll(() => page.locator('#canvas-wrap').evaluate((el) => el.scrollTop)).toBe(0);
    await graphButton(page, plane.id).click({ timeout: 5000 });
  }
  expect((await planes(board)).map((plane) => plane.graphs?.length)).toEqual([2, 2, 2]);
  const reciprocal = first.settings.originX + first.x;
  await expect.poll(() => coloredAt(board, { x: reciprocal, y: first.y + 42 }, '#235ccc')).toBe(false);
  await expect.poll(() => coloredAt(board, mathToBoard(first, { x: 1, y: 1 }), '#235ccc')).toBe(true);
  await board.move({ x: 725, y: 260 });
  await page.locator('.plane-trigger[data-plane-id="' + second.id + '"]').click();
  await settings(page).getByRole('checkbox', { name: 'Связать масштабы X и Y' }).uncheck();
  await settings(page).getByRole('spinbutton', { name: 'Масштаб Y' }).fill('26');
  await settings(page).getByRole('spinbutton', { name: 'Масштаб Y' }).press('Enter');
  await page.keyboard.press('Escape');
  await board.move({ x: 725, y: 260 });
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await planes(board))[1].settings.scaleX).toBeGreaterThan(40);
  await page.mouse.down({ button: 'middle' });
  const end = await board.screen({ x: 748, y: 267 });
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  const panned = (await planes(board))[1];
  expect(panned.settings.originX).not.toBe(second.settings.originX);
  expect(panned.settings.scaleX / panned.settings.scaleY).toBeCloseTo(40 / 26);
  expect((await planes(board))[0].settings).toEqual(first.settings);
  await board.tool('p');
  await board.drag([
    { x: 189, y: 242 },
    { x: 218, y: 279 },
    { x: 258, y: 310 },
  ]);
  expect((await board.elements()).find((el) => el.type === 'stroke')?.planeId).toBe(first.id);

  const download = page.waitForEvent('download');
  await board.exportPng();
  const png = await download;
  const base64 = (await readFile((await png.path())!)).toString('base64');
  const counts = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + data;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const count = [0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 35 && pixels[i + 1] === 92 && pixels[i + 2] === 204) count[0]++;
      if (pixels[i] === 179 && pixels[i + 1] === 52 && pixels[i + 2] === 104) count[1]++;
    }
    return count;
  }, base64);
  expect(counts[0]).toBeGreaterThan(100);
  expect(counts[1]).toBeGreaterThan(100);

  await board.move({ x: 728, y: 270 });
  await graphButton(page, second.id).click();
  await expect(panel(page).locator('img')).toHaveCount(2);
  await expect(panel(page)).not.toHaveClass(/mm-morph|mm-in/);
  await page.screenshot({ path: info.outputPath('graphs-board.png'), animations: 'disabled' });
  await panel(page).getByRole('button', { name: 'Изменить формулу' }).first().click();
  await expect(panel(page).getByRole('button', { name: 'Сохранить' })).toBeEnabled();
  await page.screenshot({ path: info.outputPath('graphs-editor.png'), animations: 'disabled' });
});

test.describe('сенсорный экран', () => {
  test.use({ hasTouch: true, deviceScaleFactor: 2, viewport: { width: 820, height: 800 } });

  test('кнопка видна без наведения, клавиатура и панель помещаются на холсте', async ({ page }) => {
    const board = await open(page);
    await page.locator('#toolbar [data-tool="coordinatePlane"]').tap();
    const at = await board.screen({ x: 470, y: 596 });
    await page.touchscreen.tap(at.x, at.y);
    const [plane] = await planes(board);
    expect(await page.evaluate(() => matchMedia('(any-pointer: coarse)').matches)).toBe(true);
    const trigger = graphButton(page, plane.id);
    await expect(trigger).toHaveClass(/plane-trigger-shown/);
    await trigger.tap();
    await panel(page).getByRole('button', { name: 'Добавить график' }).tap();
    await expect.poll(() => page.evaluate(() => window.mathVirtualKeyboard?.visible)).toBe(true);
    await input(page, 'y=x^2');
    await expect(panel(page).getByRole('button', { name: 'Сохранить' })).toBeEnabled();
    await expect
      .poll(async () => {
        const bound = (await panel(page).boundingBox())!;
        const keyboard = await page.evaluate(() => window.mathVirtualKeyboard.boundingRect.top);
        return bound.y >= 0 && bound.y + bound.height <= keyboard + 1;
      })
      .toBe(true);
    await panel(page).getByRole('button', { name: 'Сохранить' }).tap();
    expect((await planes(board))[0].graphs?.[0].latex).toBe('y=x^2');
    await expect.poll(() => page.evaluate(() => window.mathVirtualKeyboard.visible)).toBe(false);
  });
});
