import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { Board } from './fixtures';
import { createCoordinatePlane, mathToBoard } from '../src/coordinate-plane';
import { newPlaneGraph } from '../src/coordinate-plane-graphs';
import { DEFAULT_PARAMETER, graphParameterKey } from '../src/coordinate-plane-parameters';
import type { CoordinatePlaneEl } from '../src/types';

const settings = (page: Page) => page.getByRole('dialog', { name: 'Настройки координатной плоскости' });
const panel = (page: Page) => page.getByRole('dialog', { name: 'Графики', exact: true });
const graphSettings = (page: Page) => page.getByRole('dialog', { name: 'Параметры графика' });
const parameterSettings = (page: Page) => page.getByRole('dialog', { name: 'Настройки переменной a' });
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

async function clickGraph(board: Board, id: string): Promise<void> {
  const plane = (await planes(board)).find((candidate) => candidate.id === id)!;
  if (!plane.locked && !(await board.state()).selection.includes(id)) {
    await board.tool('v');
    await board.click({ x: plane.x + plane.w / 2, y: plane.y + plane.h / 2 });
  }
  const trigger = graphButton(board.page, id);
  const box = (await trigger.boundingBox())!;
  await board.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await trigger.click();
}

async function input(page: Page, latex: string): Promise<void> {
  await formula(page).evaluate((el, text) => {
    (el as HTMLElement & { value: string }).value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, latex);
}

async function add(page: Page, latex: string): Promise<void> {
  if (!(await formula(page).count())) await panel(page).getByRole('button', { name: 'Добавить график' }).click();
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

test('легенда отображает формулу в углу КП и попадает в скопированный PNG', async ({ page }) => {
  const board = await open(page);
  const plane = await drawPlane(board, 460, 345);
  const settingsTrigger = page.locator(`.plane-trigger[data-plane-id="${plane.id}"]`);
  const settingsLegend = settings(page).getByRole('switch', { name: 'Легенда графиков' });
  await settingsTrigger.click();
  await expect(settingsLegend).toBeDisabled();
  await expect(settingsLegend).not.toBeChecked();
  await page.keyboard.press('Escape');
  await clickGraph(board, plane.id);
  const legend = panel(page).getByRole('switch', { name: 'Легенда графиков' });
  await expect(legend).toBeHidden();
  await add(page, 'y=\\frac{x}{2}');
  await expect(legend).toBeVisible();
  await expect(legend).not.toBeChecked();
  const formulaSpot = await board.screen({ x: plane.x + 44, y: plane.y + 18 });
  const formulaOnBoard = () =>
    board.canvas.evaluate((element, { x, y }) => {
      const canvas = element as HTMLCanvasElement;
      const rect = canvas.getBoundingClientRect();
      const dpr = canvas.width / rect.width;
      const pixels = canvas
        .getContext('2d')!
        .getImageData(
          Math.round((x - rect.left) * dpr),
          Math.round((y - rect.top) * dpr),
          Math.round(36 * dpr),
          Math.round(16 * dpr),
        ).data;
      return pixels.some((channel, index) => index % 4 === 0 && channel < 95 && pixels[index + 1] < 95);
    }, formulaSpot);
  expect(await formulaOnBoard()).toBe(false);
  await clickGraph(board, plane.id);
  await settingsTrigger.click();
  await expect(settingsLegend).toBeEnabled();
  await settingsLegend.check();
  await expect.poll(async () => (await planes(board))[0].graphLegend).toBe(true);
  await page.keyboard.press('Escape');

  await page.evaluate(() => {
    navigator.clipboard.write = async ([item]) => {
      const bitmap = await createImageBitmap(await item.getType('image/png'));
      const png = document.createElement('canvas');
      png.width = bitmap.width;
      png.height = bitmap.height;
      const ctx = png.getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      // В области формулы нет кривой, подписи осей и цветного образца легенды.
      const pixels = ctx.getImageData((8 + 44) * 2, (8 + 18) * 2, 36 * 2, 16 * 2).data;
      const dark = pixels.some((channel, index) => index % 4 === 0 && channel < 70 && pixels[index + 1] < 70);
      document.body.dataset.copiedLegend = String(dark);
      const sample = ctx.getImageData((8 + 10) * 2, (8 + 12) * 2, 36 * 2, 60 * 2);
      const firstBlue = sample.data.findIndex(
        (channel, i) => i % 4 === 2 && channel > sample.data[i - 1] + 35 && channel > sample.data[i - 2] + 70,
      );
      document.body.dataset.copiedSwatchRow = String(Math.floor(firstBlue / (sample.width * 4)));
    };
  });
  await board.tool('v');
  await board.click({ x: plane.x - 50, y: plane.y + plane.h / 2 });
  await expect(panel(page)).toBeHidden();
  await board.click({ x: plane.x + plane.w / 2, y: plane.y + plane.h / 2 });
  await expect.poll(async () => (await board.state()).selection).toEqual([plane.id]);
  await page.keyboard.press('Control+Shift+KeyC');
  await expect(page.locator('body')).toHaveAttribute('data-copied-legend', 'true');
  const originalSwatchRow = Number(await page.locator('body').getAttribute('data-copied-swatch-row'));
  expect(originalSwatchRow).toBeGreaterThan(0);
  await expect.poll(formulaOnBoard).toBe(true);

  const handle = page.getByRole('button', { name: 'Изменить размер легенды' });
  const grip = (await handle.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 38, grip.y + grip.height / 2 + 22, { steps: 4 });
  await expect.poll(async () => (await handle.boundingBox())!.x).toBeGreaterThan(grip.x + 20);
  expect((await planes(board))[0].graphLegendScale).toBeUndefined();
  await page.mouse.up();
  const resized = (await planes(board))[0].graphLegendScale!;
  expect(resized).toBeGreaterThan(1.3);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await planes(board))[0].graphLegendScale).toBeUndefined();
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await planes(board))[0].graphLegendScale).toBe(resized);
  await board.click({ x: plane.x + plane.w / 2, y: plane.y + plane.h / 2 });
  await expect.poll(async () => (await board.state()).selection).toEqual([plane.id]);
  await page.keyboard.press('Control+Shift+KeyC');
  await expect
    .poll(async () => Number(await page.locator('body').getAttribute('data-copied-swatch-row')))
    .toBeGreaterThan(originalSwatchRow + 10);

  await clickGraph(board, plane.id);
  await expect(legend).toBeChecked();
  await legend.uncheck();
  await expect(handle).toBeHidden();
  await expect.poll(async () => (await planes(board))[0].graphLegend).toBeUndefined();
  await legend.check();
  await expect(handle).toBeVisible();
  expect((await planes(board))[0].graphLegendScale).toBe(resized);
  await panel(page).getByRole('button', { name: 'Удалить график' }).click();
  await expect(legend).toBeHidden();
  expect((await planes(board))[0].graphLegend).toBeUndefined();
  expect((await planes(board))[0].graphLegendScale).toBeUndefined();
});

test('панель графиков остаётся открытой при работе с КП', async ({ page }) => {
  const board = await open(page);
  const plane = await drawPlane(board, 460, 345);
  const center = { x: plane.x + plane.w / 2, y: plane.y + plane.h / 2 };
  const trigger = graphButton(page, plane.id);
  await clickGraph(board, plane.id);
  await board.click(center);
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await page
    .getByRole('group', { name: 'Вид координатной плоскости' })
    .getByRole('button', { name: 'Увеличить масштаб' })
    .click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await board.click({ x: plane.x - 50, y: center.y });
  await expect(panel(page)).toBeHidden();
});

test('черновик, проверка ввода, оформление, блокировка, история и перенос графиков', async ({ page }) => {
  const board = await open(page);
  const plane = await drawPlane(board, 460, 345);
  const trigger = graphButton(page, plane.id);
  const triggerPos = (await trigger.boundingBox())!;
  expect(triggerPos.y).toBeGreaterThan((await board.screen({ x: plane.x, y: plane.y + plane.h / 2 })).y);
  await clickGraph(board, plane.id);
  await expect(panel(page)).toBeVisible();
  const planeLeft = (await board.screen({ x: plane.x, y: plane.y })).x;
  const planeRight = (await board.screen({ x: plane.x + plane.w, y: plane.y })).x;
  await expect
    .poll(async () => {
      const box = (await panel(page).boundingBox())!;
      return Math.max(Math.abs(box.x - planeLeft), Math.abs(box.x + box.width - planeRight));
    })
    .toBeLessThan(1);
  await expect
    .poll(async () => (await panel(page).boundingBox())!.y)
    .toBeGreaterThan(triggerPos.y + triggerPos.height - 2);
  await expect(formula(page)).toBeVisible();
  await expect(formula(page)).toBeFocused();
  const placeholder = panel(page).locator('.plane-graph-placeholder');
  await expect(placeholder).toHaveText('Введите выражение от x');
  await expect(placeholder).toBeVisible();
  await expect(placeholder).toHaveCSS('user-select', 'none');
  await expect(placeholder).toHaveCSS('pointer-events', 'none');
  await expect(panel(page).locator('.plane-graph-editor .plane-graph-status')).toBeHidden();
  const editorControls = panel(page).locator('.plane-graph-editor-controls');
  const modes = editorControls.getByRole('tablist');
  const cancel = editorControls.getByRole('button', { name: 'Отмена' });
  const save = editorControls.getByRole('button', { name: 'Сохранить' });
  await expect(cancel.locator('svg')).toBeVisible();
  await expect(save.locator('svg')).toBeVisible();
  const [modesBox, cancelBox, saveBox] = await Promise.all([
    modes.boundingBox(),
    cancel.boundingBox(),
    save.boundingBox(),
  ]);
  expect(cancelBox!.x).toBeGreaterThan(modesBox!.x + modesBox!.width);
  expect(saveBox!.x).toBeGreaterThan(cancelBox!.x);
  await expect(panel(page).getByRole('button', { name: 'Математическая клавиатура' })).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Скрыть график' })).toHaveCount(0);
  await input(page, 'x^2+y^2=1');
  await expect(placeholder).toBeHidden();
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

  await clickGraph(board, plane.id);
  await board.move({ x: 450, y: 335 });
  await page.getByRole('button', { name: 'Заблокировать', exact: true }).click();
  await board.move({ x: 450, y: 335 });
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -70);
  await page.keyboard.up('Control');
  await board.settleCamera();
  expect((await planes(board))[0].settings).toEqual(plane.settings);
  await clickGraph(board, plane.id);
  await panel(page).getByRole('button', { name: 'Изменить формулу' }).first().click();
  await expect(panel(page).locator('.plane-graph-formula:visible')).toHaveCount(1);
  await input(page, 'y=x^2-3');
  await panel(page).getByRole('button', { name: 'Параметры', exact: true }).first().click();
  const options = graphSettings(page);
  const colorOptions = options.getByRole('group', { name: 'Цвет' });
  await expect(colorOptions.getByRole('button')).toHaveCount(12);
  await colorOptions.getByRole('button', { name: 'Зелёный' }).click();
  const thickness = options.getByRole('slider', { name: 'Толщина' });
  await thickness.press('ArrowRight');
  await options.getByRole('button', { name: 'Штриховая' }).click();
  expect((await planes(board))[0].graphs?.[0]).toMatchObject({
    latex: 'y=x',
    color: '#147959',
    width: 3,
    style: 'dashed',
  });
  await expect(options.getByRole('button', { name: 'Сохранить' })).toHaveCount(0);
  const [mainBox, optionsBox] = await Promise.all([panel(page).boundingBox(), options.boundingBox()]);
  expect(optionsBox!.x).toBeGreaterThan(mainBox!.x + mainBox!.width);
  expect(Math.abs(optionsBox!.y - mainBox!.y)).toBeLessThan(1);
  await panel(page).getByRole('button', { name: 'Сохранить' }).click();
  const [locked] = await planes(board);
  expect(locked).toMatchObject({
    locked: true,
    settings: plane.settings,
    graphs: [{ latex: 'y=x^2-3', color: '#147959', width: 3, style: 'dashed' }, { latex: 'y=1/x' }],
  });
  await panel(page).getByRole('button', { name: 'Скрыть график' }).first().click();
  expect((await planes(board))[0].graphs?.[0].visible).toBe(false);
  await panel(page).getByRole('button', { name: 'Показать график' }).click();
  await panel(page).getByRole('button', { name: 'Удалить график' }).last().click();
  await clickGraph(board, plane.id);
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
    await clickGraph(board, plane.id);
    for (const latex of expressions) await add(page, latex);
    await expect.poll(() => page.locator('#canvas-wrap').evaluate((el) => el.scrollTop)).toBe(0);
    await clickGraph(board, plane.id);
  }
  expect((await planes(board)).map((plane) => plane.graphs?.length)).toEqual([2, 2, 2]);
  const reciprocal = first.settings.originX + first.x;
  await expect.poll(() => coloredAt(board, { x: reciprocal, y: first.y + 42 }, '#235ccc')).toBe(false);
  await expect.poll(() => coloredAt(board, mathToBoard(first, { x: 1, y: 1 }), '#235ccc')).toBe(true);
  await board.click({ x: 725, y: 260 });
  await page.locator('.plane-trigger[data-plane-id="' + second.id + '"]').click();
  await settings(page).getByRole('button', { name: 'Связать масштабы X и Y', pressed: true }).click();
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

  await clickGraph(board, second.id);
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
    await panel(page).getByRole('button', { name: 'Математическая клавиатура' }).tap();
    await expect.poll(() => page.evaluate(() => window.mathVirtualKeyboard?.visible)).toBe(true);
    await input(page, 'y=x^2+a');
    await expect(panel(page).getByRole('button', { name: 'Сохранить' })).toBeEnabled();
    await expect
      .poll(async () => {
        const bound = (await panel(page).boundingBox())!;
        const keyboard = await page.evaluate(() => window.mathVirtualKeyboard.boundingRect.top);
        return bound.y >= 0 && bound.y + bound.height <= keyboard + 1;
      })
      .toBe(true);
    await panel(page).getByRole('button', { name: 'Сохранить' }).tap();
    expect((await planes(board))[0].graphs?.[0].latex).toBe('y=x^2+a');
    await expect.poll(() => page.evaluate(() => window.mathVirtualKeyboard.visible)).toBe(false);
    await panel(page).getByRole('button', { name: 'Параметры', exact: true }).tap();
    await expect(panel(page).getByRole('dialog', { name: 'Параметры графика' })).toBeVisible();
    const [formulaBox, optionsBox] = await Promise.all([
      panel(page).locator('.plane-graph-formula').boundingBox(),
      graphSettings(page).boundingBox(),
    ]);
    expect(optionsBox!.y).toBeGreaterThan(formulaBox!.y + formulaBox!.height);
    await panel(page).getByRole('button', { name: 'Настройки переменной a' }).tap();
    const variables = panel(page).getByRole('group', { name: 'Диапазон a' });
    const variableOptions = panel(page).getByRole('dialog', { name: 'Настройки переменной a' });
    await expect(variableOptions).toBeVisible();
    await expect(graphSettings(page)).toBeHidden();
    expect((await variableOptions.boundingBox())!.y).toBeGreaterThan((await variables.boundingBox())!.y);
    await variableOptions.getByRole('button', { name: 'Повтор' }).tap();
    await page.getByRole('option', { name: 'По кругу' }).tap();
    await expect(variableOptions).toBeVisible();
    const [updated] = await planes(board);
    expect(updated.parameters?.[graphParameterKey(updated.graphs![0].id, 'a')].mode).toBe('loop');
  });
});

test('значимые точки: фильтры, подсказки, история, копирование и экспорт', async ({ page }, info) => {
  test.setTimeout(45_000);
  const board = await open(page);
  const first = await drawPlane(board, 325, 280);
  const second = await drawPlane(board, 770, 280);
  const third = await drawPlane(board, 325, 615);
  async function edit(id: string) {
    await clickGraph(board, id);
  }
  const option = (name: string) => panel(page).getByRole('switch', { name, exact: true });
  const tooltip = page.locator('.plane-point-tooltip');
  const ownButtons = panel(page).getByRole('button', { name: 'Параметры', exact: true });

  await edit(first.id);
  await add(page, 'y=x^2-2');
  await expect(option('Пересечения графиков')).toBeHidden();
  await expect(option('Показывать координаты точек')).toBeVisible();
  await expect(option('Показывать координаты точек')).toBeDisabled();
  await add(page, 'y=1');
  expect((await planes(board))[0].significantPoints).toBeUndefined();
  await ownButtons.first().click();
  const graphOption = (name: string) => graphSettings(page).getByRole('switch', { name, exact: true });
  const roots = graphOption('Нули функции');
  const axis = graphOption('Пересечение с осью Y');
  const extrema = graphOption('Экстремумы');
  const intersections = option('Пересечения графиков');
  const coords = option('Показывать координаты точек');
  for (const item of [roots, axis, extrema, intersections, coords]) {
    await expect(item).not.toBeChecked();
    await item.check();
  }
  await ownButtons.nth(1).click();
  await expect(roots).not.toBeChecked();
  await expect(intersections).toBeChecked();
  await axis.check();
  await ownButtons.first().click();
  await expect(roots).toBeChecked();
  await expect(coords).toBeChecked();
  const shared = panel(page).locator('.plane-point-shared');
  await shared.evaluate((section) => {
    const observer = new MutationObserver((records) => {
      if (records.some(({ oldValue, target }) => oldValue !== null || (target as HTMLElement).hidden))
        section.setAttribute('data-switches-hidden', 'true');
    });
    observer.observe(section, {
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['hidden'],
    });
  });
  await graphSettings(page).getByRole('button', { name: 'Зелёный', exact: true }).click();
  await graphSettings(page).getByRole('slider', { name: 'Толщина' }).press('ArrowRight');
  await graphSettings(page).getByRole('button', { name: 'Штриховая' }).click();
  await axis.uncheck();
  await axis.check();
  await expect(coords).toBeVisible();
  await expect(coords).toBeEnabled();
  await expect(shared).not.toHaveAttribute('data-switches-hidden', 'true');
  await expect(panel(page)).not.toHaveClass(/mm-morph|mm-in/);
  await page.screenshot({ path: info.outputPath('significant-points-panel.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await board.tool('v');
  await board.move(mathToBoard(first, { x: 0, y: -2 }));
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText('Локальный минимум');
  await expect(tooltip).toContainText('Пересечение с осью Y');
  await board.move(mathToBoard(first, { x: Math.sqrt(3), y: 1 }));
  await expect(tooltip).toContainText('Пересечение графиков');

  await edit(first.id);
  await panel(page).getByRole('button', { name: 'Скрыть график' }).nth(1).click();
  await page.keyboard.press('Escape');
  await board.move(mathToBoard(first, { x: Math.sqrt(3), y: 1 }));
  await expect(tooltip).toBeHidden();
  await page.keyboard.press('Control+z');
  await expect(tooltip).toBeVisible();
  await page.keyboard.press('Control+Shift+z');
  await expect(tooltip).toBeHidden();
  await page.keyboard.press('Control+z');
  await expect(tooltip).toBeVisible();
  expect((await planes(board))[0].significantPoints?.coordinates).toBe(true);
  await edit(first.id);
  await coords.uncheck();
  await page.keyboard.press('Escape');
  expect((await planes(board))[0].significantPoints?.coordinates).toBeUndefined();
  await page.keyboard.press('Control+z');
  expect((await planes(board))[0].significantPoints?.coordinates).toBe(true);
  await page.keyboard.press('Control+Shift+z');
  expect((await planes(board))[0].significantPoints?.coordinates).toBeUndefined();
  await page.keyboard.press('Control+z');
  await edit(first.id);
  await panel(page).getByRole('button', { name: 'Изменить формулу' }).first().click();
  await input(page, 'y=x^2-1');
  await panel(page).getByRole('button', { name: 'Сохранить' }).click();
  await page.keyboard.press('Escape');
  await board.move(mathToBoard(first, { x: 0, y: -1 }));
  await expect(tooltip).toContainText('Локальный минимум');
  await page.keyboard.press('Control+z');
  await expect(tooltip).toBeHidden();
  await board.move(mathToBoard(first, { x: 0, y: -2 }));
  await expect(tooltip).toContainText('Локальный минимум');

  for (const [plane, latex] of [
    [second, 'y=\\sin(x)'],
    [third, 'y=\\sqrt{x}'],
  ] as const) {
    await edit(plane.id);
    await add(page, latex);
    await ownButtons.first().click();
    await roots.check();
    await axis.check();
    await extrema.check();
    await coords.check();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
  await board.move(mathToBoard(third, { x: 0, y: 0 }));
  await expect(tooltip).toContainText('Нуль функции');
  await expect(tooltip).toContainText('Локальный минимум');
  await page.screenshot({ path: info.outputPath('significant-points-board.png'), animations: 'disabled' });

  const center2 = mathToBoard(second, { x: 0, y: 0 });
  await board.move(center2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await planes(board))[1].settings.scaleX).toBeGreaterThan(40);
  await page.mouse.down({ button: 'middle' });
  const end = await board.screen({ x: center2.x + 25, y: center2.y + 16 });
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  const moved = (await planes(board))[1];
  expect(moved.settings.originX).not.toBe(second.settings.originX);
  await board.move(mathToBoard(moved, { x: 0, y: 0 }));
  await expect(tooltip).toContainText('Нуль функции');
  await board.move({ x: moved.x + moved.w / 2, y: moved.y + moved.h / 2 });
  await page.locator('.plane-trigger[data-plane-id="' + second.id + '"]').click();
  await settings(page).getByRole('button', { name: 'Связать масштабы X и Y', pressed: true }).click();
  const scaleY = settings(page).getByRole('spinbutton', { name: 'Масштаб Y' });
  await scaleY.fill('29');
  await scaleY.press('Enter');
  await page.keyboard.press('Escape');
  await expect(settings(page)).toBeHidden();
  if (!(await board.state()).selection.includes(second.id))
    await board.click({ x: moved.x + moved.w / 2, y: moved.y + moved.h / 2 });
  await board.drag([
    { x: moved.x + moved.w + 1, y: moved.y + moved.h + 1 },
    { x: moved.x + moved.w + 45, y: moved.y + moved.h + 27 },
  ]);
  const resized = (await planes(board))[1];
  expect(resized.w).toBeGreaterThan(moved.w);
  expect(resized.settings.scaleY).toBe(29);
  await board.move(mathToBoard(resized, { x: Math.PI / 2, y: 1 }));
  await expect(tooltip).toContainText('Локальный максимум');

  await board.tool('p');
  const a = mathToBoard(first, { x: -0.5, y: -2 });
  const b = mathToBoard(first, { x: 0.5, y: -2 });
  await board.drag([a, b]);
  expect((await board.elements()).find((el) => el.type === 'stroke')?.planeId).toBe(first.id);
  await expect(tooltip).toBeHidden();
  await board.tool('v');
  await board.click({ x: first.x + 28, y: first.y + 25 });
  await page.keyboard.press('Control+d');
  const duplicate = (await planes(board)).at(-1)!;
  const original = (await planes(board))[0];
  expect(duplicate.significantPoints?.coordinates).toBe(true);
  expect(Object.keys(duplicate.significantPoints?.graphs ?? {}).sort()).toEqual(
    duplicate.graphs?.map((g) => g.id).sort(),
  );
  expect(duplicate.graphs?.map((g) => g.id)).not.toEqual(original.graphs?.map((g) => g.id));
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect.poll(async () => (await planes(board)).length).toBe(5);
  const pasted = (await planes(board)).at(-1)!;
  expect(pasted.significantPoints?.intersections).toBe(true);
  expect(Object.keys(pasted.significantPoints?.graphs ?? {}).sort()).toEqual(pasted.graphs?.map((g) => g.id).sort());
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await planes(board)).length).toBe(4);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await planes(board)).length).toBe(3);
  await page.keyboard.press('Escape');
  await board.saved();
  const before = await planes(board);
  await page.reload();
  await board.ready();
  expect(await planes(board)).toEqual(before);

  const projectDownload = page.waitForEvent('download');
  await page.locator('#btn-export').click();
  await page.locator('#export-menu [data-action="project"]').click();
  const json = JSON.parse(await readFile((await (await projectDownload).path())!, 'utf8'));
  expect(json.pages[0].elements.filter((el: CoordinatePlaneEl) => el.type === 'coordinatePlane')).toEqual(before);
  const png = page.waitForEvent('download');
  await board.exportPng();
  const screenshot = await png;
  await screenshot.saveAs(info.outputPath('significant-points-export.png'));
  const base64 = (await readFile((await screenshot.path())!)).toString('base64');
  const painted = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + data;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let marker = 0;
    let label = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 38 && pixels[i + 1] === 52 && pixels[i + 2] === 73) marker++;
      if (pixels[i] === 249 && pixels[i + 1] === 251 && pixels[i + 2] === 254) label++;
    }
    return { marker, label };
  }, base64);
  expect(painted.marker).toBeGreaterThan(8);
  expect(painted.label).toBeGreaterThan(40);
});

test.describe('значимые точки на сенсорном экране', () => {
  test.use({ hasTouch: true, viewport: { width: 820, height: 800 } });
  test('касание маркера показывает подсказку и сохраняет обычное выделение', async ({ page }) => {
    const board = await open(page);
    const plane = await drawPlane(board, 380, 310);
    await clickGraph(board, plane.id);
    await add(page, 'y=x^2');
    await panel(page).getByRole('button', { name: 'Параметры', exact: true }).click();
    await graphSettings(page).getByRole('switch', { name: 'Нули функции', exact: true }).check();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await board.tool('v');
    const origin = await board.screen(mathToBoard(plane, { x: 0, y: 0 }));
    const tooltip = page.locator('.plane-point-tooltip');
    await expect(async () => {
      await page.keyboard.press('Escape');
      await page.touchscreen.tap(origin.x, origin.y);
      await expect(tooltip).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 6000 });
    expect((await board.state()).selection).toContain(plane.id);
    await expect(tooltip).toContainText('Нуль функции');
    await page.touchscreen.tap(origin.x + 60, origin.y + 70);
    await expect(tooltip).toBeHidden();
  });
});

test('переменные независимы для каждого графика, ползунок и сеанс анимации отменяются целиком', async ({
  page,
}, info) => {
  const board = await open(page);
  const first = await drawPlane(board, 425, 350);
  const second = await drawPlane(board, 950, 350);
  await clickGraph(board, second.id);
  await add(page, 'y=ax');
  await page.keyboard.press('Escape');
  await clickGraph(board, first.id);
  await add(page, 'y=x^2-a');
  const ui = panel(page);
  const firstGraph = ui.locator('.plane-graph-group').first();
  const secondGraph = ui.locator('.plane-graph-group').nth(1);
  const value = firstGraph.getByRole('spinbutton', { name: 'Значение a' });
  await value.fill('2');
  await value.press('Enter');
  const parameter = async (id = first.id, graphIndex = 0) => {
    const plane = (await planes(board)).find((candidate) => candidate.id === id);
    const graph = plane?.graphs?.[graphIndex];
    return graph && plane?.parameters?.[graphParameterKey(graph.id, 'a')];
  };
  await expect.poll(async () => (await parameter())?.value).toBe(2);
  await add(page, 'y=ax+b');
  await expect(value).toHaveValue('2');
  const otherValue = secondGraph.getByRole('spinbutton', { name: 'Значение a' });
  await expect(otherValue).toHaveValue('1');
  await otherValue.fill('3');
  await otherValue.press('Enter');
  await expect.poll(() => parameter(first.id, 1)).toMatchObject({ value: 3 });
  await expect(value).toHaveValue('2');
  expect((await parameter(second.id))?.value).toBe(1);
  const slider = firstGraph.getByRole('slider', { name: 'Ползунок a' });
  const range = firstGraph.getByRole('group', { name: 'Диапазон a' });
  const min = range.getByRole('spinbutton', { name: 'Минимум' });
  const max = range.getByRole('spinbutton', { name: 'Максимум' });
  const settings = firstGraph.getByRole('button', { name: 'Настройки переменной a' });
  expect((await value.boundingBox())!.y).toBeLessThan((await slider.boundingBox())!.y);
  const reset = firstGraph.getByRole('button', { name: 'Сбросить значение и диапазон a' });
  expect((await reset.boundingBox())!.x).toBeLessThan((await settings.boundingBox())!.x);
  const variables = firstGraph.locator('summary').filter({ hasText: 'Переменные' });
  await variables.click();
  await expect(value).toBeHidden();
  await expect(otherValue).toBeVisible();
  await variables.click();
  await expect(value).toBeVisible();
  await expect(ui.getByRole('button', { name: /Остановить анимацию/ })).toHaveCount(0);
  await slider.evaluate((el) => {
    el.addEventListener('pointerdown', () => el.setAttribute('data-pressed', 'yes'));
  });
  const bounds = (await slider.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width * 0.69, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.3, bounds.y + bounds.height / 2, { steps: 12 });
  expect((await parameter())?.value).toBe(2);
  const before = await value.inputValue();
  const dragged = Number(await slider.inputValue());
  console.log('drag', await slider.getAttribute('data-pressed'), before, dragged);
  expect(dragged).toBeLessThan(0);
  // Поле получает предпросмотр при отрисовке кадра после события input.
  await expect.poll(async () => Number((await value.inputValue()).replace(',', '.'))).toBe(dragged);
  expect((await parameter())?.value).toBe(2);
  console.log('preview', await value.inputValue(), (await parameter())?.value);
  await page.mouse.up();
  await expect.poll(async () => (await parameter())?.value).toBe(dragged);
  console.log('saved', (await parameter())?.value);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await parameter())?.value).toBe(2);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await parameter())?.value).toBe(dragged);
  await clickGraph(board, first.id);
  const joystick = range.locator('.range-input-joystick').first();
  await joystick.hover();
  const grip = (await joystick.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 - 20, grip.y + grip.height / 2);
  await expect(min).not.toHaveValue('-5');
  expect((await parameter())?.min).toBe(-5);
  await page.mouse.up();
  await expect.poll(async () => (await parameter())?.min).toBeLessThan(-5);
  await min.fill('-3');
  await min.press('Enter');
  await max.fill('-4');
  await max.press('Enter');
  await expect(max).toHaveValue('5');
  await max.fill('4');
  await max.press('Enter');
  await expect.poll(parameter).toMatchObject({ min: -3, max: 4 });

  await settings.click();
  const options = parameterSettings(page);
  await expect(options).toHaveClass(/plane-graph-settings-floating/);
  const step = options.getByRole('spinbutton', { name: 'Шаг', exact: true });
  await step.fill('8');
  await step.press('Enter');
  await expect(options.getByText('Шаг не должен превышать длину диапазона.')).toBeVisible();
  await expect.poll(parameter).toMatchObject({ step: 0.1 });
  await step.fill('0.25');
  await options.getByRole('spinbutton', { name: 'Время прохода, с' }).fill('1');
  await options.getByRole('button', { name: 'Повтор' }).click();
  await page.getByRole('option', { name: 'По кругу' }).click();
  const speed = options.getByRole('button', { name: 'Скорость анимации' });
  await expect(speed).toHaveAttribute('data-value', '1');
  await speed.click();
  await expect(page.getByRole('listbox', { name: 'Скорость анимации' }).getByRole('option')).toHaveCount(6);
  await page.getByRole('option', { name: '0.5x', exact: true }).click();
  await page.screenshot({ path: info.outputPath('parameter-settings.png') });
  await expect(options.getByRole('button', { name: 'Применить' })).toHaveCount(0);
  await expect.poll(parameter).toMatchObject({ min: -3, max: 4, step: 0.25, duration: 1, mode: 'loop', speed: 0.5 });
  await page.keyboard.press('Escape');
  await value.fill('0');
  await value.press('Enter');
  await firstGraph.getByRole('button', { name: 'Запустить анимацию a' }).click();
  await ui.getByRole('button', { name: 'Запустить анимацию b' }).click();
  await expect(value).not.toHaveValue('0');
  await expect(otherValue).toHaveValue('3');
  await settings.click();
  await speed.click();
  await page.getByRole('option', { name: '2x', exact: true }).click();
  await expect(firstGraph.getByRole('button', { name: 'Приостановить анимацию a' })).toBeVisible();
  await expect.poll(parameter).toMatchObject({ speed: 2, value: 0 });
  await page.keyboard.press('Escape');
  await page.screenshot({ path: info.outputPath('parameters-running.png') });
  expect((await parameter())?.value).toBe(0);
  await firstGraph.getByRole('button', { name: 'Приостановить анимацию a' }).click();
  const paused = await value.inputValue();
  const wave = ui.getByRole('spinbutton', { name: 'Значение b' });
  const previousB = await wave.inputValue();
  await expect(wave).not.toHaveValue(previousB);
  expect(await value.inputValue()).toBe(paused);
  await firstGraph.getByRole('button', { name: 'Продолжить анимацию a' }).click();
  await expect(value).not.toHaveValue(paused);
  await ui.getByRole('slider', { name: 'Ползунок b' }).press('End');
  await slider.press('End');
  await expect.poll(async () => (await parameter())?.value).toBe(4);
  const stopped = (await parameter())?.value;
  expect(stopped).not.toBe(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await parameter())?.value).toBe(0);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await parameter())?.value).toBe(stopped);
  await expect.poll(async () => (await board.state()).dirty).toBe(false);
  await page.reload();
  await board.ready();
  await expect.poll(async () => (await parameter())?.value).toBe(stopped);
  expect((await parameter(second.id))?.value).toBe(1);
  expect((await parameter(first.id, 1))?.value).toBe(3);
  await clickGraph(board, first.id);
  await reset.click();
  await expect.poll(parameter).toMatchObject({ min: -5, max: 5, step: 0.1, value: 1, duration: 1, speed: 2 });
  await expect(min).toHaveValue('-5');
  await expect(max).toHaveValue('5');
});

test('остановка возвращает актуальные точки, а копия и экспорт сохраняют переменные', async ({ page }, info) => {
  const board = await open(page);
  const plane = await drawPlane(board, 455, 355);
  const ui = panel(page);
  await clickGraph(board, plane.id);
  await add(page, 'y=x^2-a');
  await ui.getByRole('button', { name: 'Параметры', exact: true }).click();
  await graphSettings(page).getByRole('switch', { name: 'Нули функции', exact: true }).check();
  await graphSettings(page).getByRole('switch', { name: 'Экстремумы', exact: true }).check();
  await page.keyboard.press('Escape');
  const root = mathToBoard(plane, { x: 1, y: 0 });
  const tooltip = page.locator('.plane-point-tooltip');
  await page.keyboard.press('Escape');
  await board.tool('v');
  await board.move(root);
  await expect(tooltip).toContainText('Нуль функции');
  await clickGraph(board, plane.id);
  const options = parameterSettings(page);
  const max = ui.getByRole('group', { name: 'Диапазон a' }).getByRole('spinbutton', { name: 'Максимум' });
  await max.fill('2');
  await max.press('Enter');
  await ui.getByRole('button', { name: 'Настройки переменной a' }).click();
  await options.getByRole('spinbutton', { name: 'Время прохода, с' }).fill('0.5');
  await options.getByRole('button', { name: 'Повтор' }).click();
  await page.getByRole('option', { name: 'Однократно' }).click();
  await page.keyboard.press('Escape');
  const value = ui.getByRole('spinbutton', { name: 'Значение a' });
  await value.fill('-2');
  await value.press('Enter');
  await page.keyboard.press('Escape');
  await board.move(root);
  await expect(tooltip).toBeHidden();
  await board.move(mathToBoard(plane, { x: 0, y: 2 }));
  await expect(tooltip).toContainText('Локальный минимум');
  await clickGraph(board, plane.id);
  await ui.getByRole('button', { name: 'Запустить анимацию a' }).click();
  await expect(value).toHaveValue('2');
  await expect(ui.getByRole('button', { name: 'Запустить анимацию a' })).toBeVisible();
  await page.keyboard.press('Escape');
  await board.move(mathToBoard(plane, { x: Math.sqrt(2), y: 0 }));
  await expect(tooltip).toContainText('Нуль функции');
  await board.move(root);
  await expect(tooltip).toBeHidden();
  const committed = (await planes(board))[0];
  if (!(await board.state()).selection.includes(plane.id)) await board.click({ x: plane.x + 15, y: plane.y + 16 });
  expect((await board.state()).selection).toContain(plane.id);
  await page.keyboard.press('Control+d');
  await expect.poll(async () => (await planes(board)).length).toBe(2);
  expect((await planes(board))[1].parameters).toEqual(committed.parameters);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Escape');
  const [json] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      await page.locator('#btn-export').click();
      await page.locator('#export-menu [data-action="project"]').click();
    })(),
  ]);
  const file = JSON.parse(await readFile((await json.path())!, 'utf8'));
  expect(file.pages[0].elements).toEqual([committed]);
  const download = page.waitForEvent('download');
  await board.exportPng();
  await (await download).saveAs(info.outputPath('parameters-export.png'));
  await importGraphScene(page, file.pages[0].elements);
  await expect.poll(async () => (await planes(board))[0]?.parameters).toEqual(committed.parameters);
});

function densePlanes(animated: boolean): CoordinatePlaneEl[] {
  return [155, 760].map((x, planeIndex) => {
    const graphs = Array.from({ length: 12 }, (_, i) =>
      newPlaneGraph(
        'graph-' + i,
        i,
        '\\sin(' +
          (animated ? '(' + (8 + i + planeIndex) + '+a-1)x' : 8 + i + planeIndex + 'x') +
          ')+' +
          i / 20 +
          (animated ? '+b-1' : ''),
      ),
    );
    return {
      ...createCoordinatePlane('busy-plane-' + planeIndex, { x, y: 205, w: 500, h: 360 }),
      graphs,
      ...(animated ? { parameters: { a: DEFAULT_PARAMETER, b: DEFAULT_PARAMETER } } : {}),
      significantPoints: {
        intersections: true,
        coordinates: true,
        graphs: Object.fromEntries(graphs.map(({ id }) => [id, { roots: true, extrema: true }])),
      },
    };
  });
}

async function importGraphScene(page: Page, elements: CoordinatePlaneEl[]): Promise<void> {
  const source = {
    id: 'dense-graphs',
    name: 'Проба значимых точек',
    pages: [{ id: 'graphs', elements, grid: 'none' }],
  };
  await page.locator('#btn-help').click();
  await page.locator('#help-menu').getByRole('button', { name: 'Справка' }).click();
  await page.locator('#side-panel .sp-mode').click();
  await page.locator('.ss-menu [data-value="import"]').click();
  const file = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Файл проекта/ }).click();
  await (
    await file
  ).setFiles({
    name: 'dense-graphs.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(source)),
  });
}

test('две КП по 12 графиков остаются отзывчивыми при локальных жестах', async ({ page }, info) => {
  const board = await open(page);
  await importGraphScene(page, densePlanes(false));
  await expect.poll(async () => (await planes(board)).map((plane) => plane.graphs?.length)).toEqual([12, 12]);
  if (await page.locator('#side-panel').isVisible()) await page.locator('#side-panel-close').click();
  await board.tool('v');
  await board.settleCamera();
  const tooltip = page.locator('.plane-point-tooltip');
  const first = (await planes(board))[0];
  const origin = mathToBoard(first, { x: 0, y: 0 });
  await board.move(origin);
  await expect(tooltip).toBeVisible();

  const stats = page.evaluate(
    () =>
      new Promise<{ frames: number; maxGapMs: number }>((resolve) => {
        const start = performance.now();
        let last = start,
          frames = 0,
          maxGap = 0;
        function frame(now: number) {
          frames++;
          maxGap = Math.max(maxGap, now - last);
          last = now;
          if (now - start < 1000) requestAnimationFrame(frame);
          else resolve({ frames, maxGapMs: Math.round(maxGap) });
        }
        requestAnimationFrame(frame);
      }),
  );
  await page.mouse.down({ button: 'middle' });
  const end = await board.screen({ x: origin.x + 64, y: origin.y + 36 });
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up({ button: 'middle' });
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -180);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await planes(board))[0].settings.scaleX).toBeGreaterThan(40);
  const moved = (await planes(board))[0];
  expect(moved.settings.originX).not.toBe(first.settings.originX);
  await board.move(mathToBoard(moved, { x: 0, y: 0 }));
  await expect(tooltip).toBeVisible();
  const measured = await stats;
  expect(measured.frames).toBeGreaterThan(5);
  expect(measured.maxGapMs).toBeLessThan(500);
  await info.attach('Кадры при панорамировании и смене масштаба', {
    body: JSON.stringify(measured),
    contentType: 'application/json',
  });
  await page.setViewportSize({ width: 1440, height: 560 });
  await clickGraph(board, first.id);
  const scroller = panel(page).locator('.plane-graph-scroll').first();
  const thumb = panel(page).locator(':scope > .oscroll-thumb-y');
  await expect(panel(page)).not.toHaveClass(/mm-morph|mm-in/);
  await expect(thumb).toBeVisible();
  await expect(scroller).toHaveCSS('scrollbar-width', 'none');
  await scroller.hover({ position: { x: 16, y: 70 } });
  await page.mouse.wheel(0, 170);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});

test('две КП по 12 графиков одновременно анимируют четыре параметра', async ({ page }, info) => {
  const board = await open(page);
  await importGraphScene(page, densePlanes(true));
  await expect.poll(async () => (await planes(board)).map((plane) => plane.graphs?.length)).toEqual([12, 12]);
  if (await page.locator('#side-panel').isVisible()) await page.locator('#side-panel-close').click();
  await board.tool('v');
  await board.settleCamera();
  for (const plane of await planes(board)) {
    await clickGraph(board, plane.id);
    const graph = panel(page).locator('.plane-graph-group').first();
    for (const name of ['a', 'b']) await graph.getByRole('button', { name: 'Запустить анимацию ' + name }).click();
    await expect(graph.getByRole('spinbutton', { name: 'Значение a' })).not.toHaveValue('1');
    if (plane.id === 'busy-plane-0') await page.keyboard.press('Escape');
  }
  const measured = await page.evaluate(
    () =>
      new Promise<{ frames: number; maxGapMs: number; updates: number }>((resolve) => {
        const start = performance.now();
        const field = document.querySelector<HTMLInputElement>('.plane-parameter-value input')!;
        let last = start,
          frames = 0,
          maxGap = 0,
          updates = 0,
          priorValue = field.value;
        function frame(now: number) {
          frames++;
          maxGap = Math.max(maxGap, now - last);
          last = now;
          if (field.value !== priorValue) {
            priorValue = field.value;
            updates++;
          }
          if (now - start < 1000) requestAnimationFrame(frame);
          else resolve({ frames, maxGapMs: Math.round(maxGap), updates });
        }
        requestAnimationFrame(frame);
      }),
  );
  expect(measured.frames).toBeGreaterThan(10);
  expect(measured.updates).toBeGreaterThan(8);
  expect(measured.maxGapMs).toBeLessThan(400);
  await info.attach('Кадры при движении четырёх коэффициентов', {
    body: JSON.stringify(measured),
    contentType: 'application/json',
  });
});
