import { expect, test, type Page } from '@playwright/test';
import { Board, type El } from './fixtures';
import { createCoordinatePlane } from '../src/coordinate-plane';
import { GRAPH_LIMITS } from '../src/coordinate-plane-graphs';
import { DEFAULT_PARAMETER, graphParameterKey, PARAMETER_LIMITS } from '../src/coordinate-plane-parameters';

const formulaEditor = (page: Page) => page.getByRole('region', { name: 'Редактор формулы' });
const graphPanel = (page: Page) => page.getByRole('dialog', { name: 'Графики', exact: true });

async function open(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('abax.tips-disabled', '1');
    localStorage.setItem('doska.settings', JSON.stringify({ animationMode: 'off' }));
    localStorage.setItem(
      'doska.professional-tools.',
      JSON.stringify({
        preferences: { subjects: ['math'], tools: ['formulas', 'coordinate-plane'] },
        pending: false,
      }),
    );
  });
  const board = new Board(page);
  await board.open('/', 'select');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  return board;
}

async function enterFormula(board: Board, latex: string, x: number, y: number) {
  const { page } = board;
  await page.locator('#toolbar [data-tool="handwrittenMath"]').click();
  await page.getByRole('button', { name: /Клавиатурный ввод/ }).click();
  await board.click({ x, y });
  const editor = formulaEditor(page);
  await expect(editor.locator('math-field')).toBeFocused();
  await page.evaluate((value) => navigator.clipboard.writeText(value), latex);
  await page.keyboard.press('Control+v');
  await editor.getByRole('button', { name: 'Вставить' }).click();
  await expect(editor).toBeHidden();
  return (await board.elements()).findLast((element) => element.type === 'math')!;
}

async function build(board: Board) {
  await board.quickMenu.getByRole('button', { name: 'Действия с графиком' }).click();
  await board.quickMenu.getByRole('button', { name: 'Построить график', exact: true }).click();
}

async function expectGraphButtonSize(board: Board) {
  const graph = await board.quickMenu.getByRole('button', { name: 'Действия с графиком' }).boundingBox();
  const edit = await board.quickMenu.getByRole('button', { name: 'Редактировать', exact: true }).boundingBox();
  expect(graph).not.toBeNull();
  expect(edit).not.toBeNull();
  expect(graph!.width).toBe(edit!.width);
  expect(graph!.height).toBe(edit!.height);
}

async function pickExisting(board: Board) {
  await board.quickMenu.locator('.qm-math-graph summary').click();
  await board.quickMenu.getByRole('button', { name: 'Добавить на существующую координатную плоскость' }).click();
}

test('клавиатурная формула, размещение, история, сохранение и удаление оригинала', async ({ page }, info) => {
  const board = await open(page);
  const source = await enterFormula(board, 'y=ax^2', 325, 360);
  await expectGraphButtonSize(board);
  await board.quickMenu.getByRole('button', { name: 'Действия с графиком' }).click();
  await expect(
    board.quickMenu.getByRole('button', { name: 'Добавить на существующую координатную плоскость' }),
  ).toHaveCount(0);
  const graphOptions = board.quickMenu.locator('.qm-math-graph-options');
  await expect(graphOptions).toBeVisible();
  expect((await graphOptions.boundingBox())!.y).toBeLessThan((await board.quickMenu.boundingBox())!.y);
  await board.quickMenu.getByRole('button', { name: 'Действия с графиком' }).click();
  await build(board);
  await expect.poll(() => board.count('coordinatePlane')).toBe(1);
  const [original, plane] = await board.elements();
  expect(original).toEqual(source);
  expect(plane).toMatchObject({
    type: 'coordinatePlane',
    graphs: [{ latex: 'y=ax^2' }],
    parameters: { [graphParameterKey(plane.graphs[0].id, 'a')]: { value: 1 } },
  });
  expect(plane.x).toBeGreaterThan(source.x + source.w);
  expect((await board.state()).selection).toEqual([plane.id]);
  await expect
    .poll(() =>
      board.canvas.evaluate((canvas) => {
        const ctx = (canvas as HTMLCanvasElement).getContext('2d')!;
        const pixels = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] === 35 && pixels[i + 1] === 92 && pixels[i + 2] === 204) return true;
        }
        return false;
      }),
    )
    .toBe(true);
  await page.screenshot({ path: info.outputPath('formula-to-graph.png'), animations: 'disabled' });

  await page.keyboard.press('Control+z');
  await expect.poll(() => board.elements()).toEqual([source]);
  await page.keyboard.press('Control+y');
  await expect.poll(() => board.elements()).toEqual([source, plane]);
  await board.click({ x: source.x + source.w / 2, y: source.y + source.h / 2 });
  await page.keyboard.press('Delete');
  await expect.poll(() => board.elements()).toEqual([plane]);
  await expect.poll(async () => (await board.state()).dirty).toBe(false);
  await page.reload();
  await board.ready();
  await expect.poll(() => board.elements()).toEqual([plane]);
});

test('выбор существующей КП, Escape, несколько графиков и диагностическое сообщение', async ({ page }, info) => {
  const board = await open(page);
  const source = await enterFormula(board, 'y=x^2', 325, 360);
  await build(board);
  await expect.poll(() => board.count('coordinatePlane')).toBe(1);
  const plane = (await board.elements()).find((element) => element.type === 'coordinatePlane')!;
  await enterFormula(board, 'y=a/x', 280, 490);
  await board.quickMenu.getByRole('button', { name: 'Действия с графиком' }).click();
  await expect(
    board.quickMenu.getByRole('button', { name: 'Добавить на существующую координатную плоскость' }),
  ).toBeVisible();
  await board.quickMenu.getByRole('button', { name: 'Действия с графиком' }).click();
  await pickExisting(board);
  const guide = page.locator('.formula-graph-guide');
  const highlight = page.locator('.formula-graph-target');
  const center = { x: plane.x + plane.w / 2, y: plane.y + plane.h / 2 };
  await expect(guide).toBeVisible();
  await board.move(center);
  await expect(highlight).toBeVisible();
  await page.screenshot({ path: info.outputPath('choose-coordinate-plane.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(guide).toBeHidden();
  expect((await board.elements()).find((el) => el.id === plane.id)).toEqual(plane);

  await pickExisting(board);
  await expect(guide).toBeVisible();
  await board.drag([center, { x: center.x + 30, y: center.y }]);
  await expect(guide).toBeVisible();
  expect((await board.elements()).find((el) => el.id === plane.id)).toEqual(plane);
  await board.click(center);
  await expect(guide).toBeHidden();
  const updated = (await board.elements()).find((el) => el.id === plane.id)!;
  expect(updated.settings).toEqual(plane.settings);
  expect(updated.graphs).toMatchObject([plane.graphs[0], { latex: 'y=a/x' }]);
  expect(updated.parameters).toMatchObject({ [graphParameterKey(updated.graphs[1].id, 'a')]: { value: 1 } });
  expect((await board.elements()).find((el) => el.id === source.id)).toEqual(source);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await board.elements()).find((el) => el.id === plane.id)).toEqual(plane);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await board.elements()).find((el) => el.id === plane.id)).toEqual(updated);
  const bad = await enterFormula(board, 'x^2+y^2=1', 270, 220);
  await build(board);
  await expect(page.getByText(/Введите явную функцию/).first()).toBeVisible();
  expect(await board.count('coordinatePlane')).toBe(1);
  expect((await board.elements()).find((el) => el.id === bad.id)).toEqual(bad);
});

test('заполненная КП не принимает график из формулы', async ({ page }) => {
  const board = await open(page);
  await enterFormula(board, 'x^2', 330, 420);
  await build(board);
  await expect.poll(() => board.count('coordinatePlane')).toBe(1);
  await page.evaluate((count) => {
    const board = (window as any).__doska.state.board;
    board.elements = board.elements.map((el: any) =>
      el.type !== 'coordinatePlane'
        ? el
        : {
            ...el,
            graphs: Array.from({ length: count }, (_, i) => ({ ...el.graphs[0], id: 'existing-' + i })),
          },
    );
  }, GRAPH_LIMITS.count);
  await enterFormula(board, 'x+1', 320, 245);
  await pickExisting(board);
  await expect(page.getByText('На этой странице нет КП со свободным местом для графика').first()).toBeVisible();
  await expect(page.locator('.formula-graph-guide')).toBeHidden();
  expect((await board.elements()).find((el) => el.type === 'coordinatePlane')?.graphs).toHaveLength(GRAPH_LIMITS.count);
});

test('подтверждение загрузки, отмена, ошибка и клавиатурный ввод без модели', async ({ page }) => {
  let downloads = 0;
  let requestStarted: () => void;
  const started = new Promise<void>((resolve) => {
    requestStarted = resolve;
  });
  let failDownload: () => void;
  const failure = new Promise<void>((resolve) => {
    failDownload = resolve;
  });
  await page.route('https://huggingface.co/**', (route) => route.fulfill({ status: 503, body: '' }));
  await page.route('**/math-model/**', async (route) => {
    downloads++;
    if (downloads === 1) {
      requestStarted();
      await failure;
    }
    await route.abort().catch(() => {});
  });
  const board = await open(page);
  await enterFormula(board, 'x^2', 320, 400);
  await build(board);
  await expect.poll(() => board.count('coordinatePlane')).toBe(1);
  await page.getByRole('button', { name: 'Графики', exact: true }).click();
  const panel = graphPanel(page);
  await panel.getByRole('button', { name: 'Добавить график' }).click();
  const handwriting = panel.getByRole('tab', { name: 'От руки' });
  const prompt = panel.locator('.math-model-popup');
  await handwriting.click();
  await expect(prompt.getByRole('button', { name: 'Скачать' })).toBeVisible();
  expect(downloads).toBe(0);
  await prompt.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(panel.locator('math-field')).toBeVisible();
  expect(downloads).toBe(0);
  await handwriting.click();
  await prompt.getByRole('button', { name: 'Скачать' }).click();
  await started;
  await prompt.getByRole('button', { name: 'Отменить загрузку' }).click();
  failDownload!();
  await expect(panel.locator('math-field')).toBeVisible();
  await handwriting.click();
  await prompt.getByRole('button', { name: 'Скачать' }).click();
  await expect(prompt.getByRole('status')).toHaveText('Не удалось скачать модель распознавания');
  await panel.getByRole('tab', { name: 'Клавиатура' }).click();
  const field = panel.locator('math-field');
  await expect(field).toBeFocused();
  await field.press('x');
  await field.press('+');
  await field.press('2');
  const save = panel.getByRole('button', { name: 'Сохранить' });
  await expect(save).toBeEnabled();
  await save.click();
  expect((await board.elements()).find((el) => el.type === 'coordinatePlane')?.graphs).toMatchObject([
    { latex: 'x^2' },
    { latex: 'x+2' },
  ]);
});

test.describe('сенсорный выбор КП', () => {
  test.use({ hasTouch: true, viewport: { width: 820, height: 800 } });

  test('добавляет график касанием по плоскости', async ({ page }) => {
    const board = await open(page);
    await enterFormula(board, 'y=x', 190, 310);
    await expectGraphButtonSize(board);
    await board.quickMenu.getByRole('button', { name: 'Действия с графиком' }).tap();
    await board.quickMenu.getByRole('button', { name: 'Построить график' }).tap();
    await expect.poll(() => board.count('coordinatePlane')).toBe(1);
    const plane = (await board.elements()).find((el) => el.type === 'coordinatePlane')!;
    await enterFormula(board, 'y=x^2', 185, 445);
    await board.quickMenu.locator('.qm-math-graph summary').tap();
    await board.quickMenu.getByRole('button', { name: 'Добавить на существующую координатную плоскость' }).tap();
    await expect(page.locator('.formula-graph-guide')).toBeVisible();
    const center = await board.screen({ x: plane.x + plane.w / 2, y: plane.y + plane.h / 2 });
    await page.touchscreen.tap(center.x, center.y);
    await expect(page.locator('.formula-graph-guide')).toBeHidden();
    expect(await board.count('coordinatePlane')).toBe(1);
    expect((await board.elements()).find((el) => el.id === plane.id)?.graphs).toMatchObject([
      { latex: 'y=x' },
      { latex: 'y=x^2' },
    ]);
  });
});

const dropHint = (page: Page) => page.locator('.formula-drop-hint');
const centerOf = (el: El) => ({ x: el.x + el.w / 2, y: el.y + el.h / 2 });
const dropPlane = () => createCoordinatePlane('drop-plane', { x: 510, y: 210, w: 430, h: 360 });

async function seedPlanes(board: Board, ...planes: El[]) {
  await board.page.evaluate((added) => {
    const app = (window as any).__doska;
    app.state.board.elements = [...app.state.board.elements, ...added];
    app.requestRender();
  }, planes);
}

async function grabFormula(board: Board, source: El) {
  await board.move(centerOf(source));
  await board.page.mouse.down();
}

test('перенос из панели графиков вставляет MathEl или строит график на другой КП', async ({ page }) => {
  const board = await open(page);
  const plane = {
    ...dropPlane(),
    graphs: [{ id: 'existing', latex: 'x^2', color: '#235ccc', width: 2, style: 'solid', visible: true }],
  };
  const target = createCoordinatePlane('second-plane', { x: 995, y: 240, w: 340, h: 350 });
  await seedPlanes(board, plane, target);
  await board.click(centerOf(plane));
  await page.locator('.plane-graph-trigger[data-plane-id="drop-plane"]').click();
  const panel = graphPanel(page);
  const row = panel.getByRole('button', { name: /Изменить формулу/ });
  await expect(row.locator('img')).toBeVisible();
  const grab = async (item: typeof row) => {
    const box = (await item.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
  };

  await grab(row);
  await board.move({ x: 340, y: 650 }, 12);
  await expect(dropHint(page)).toHaveText('Вставить формулу');
  await page.mouse.up();
  await expect.poll(() => board.count('math')).toBe(1);
  const before = await board.elements();
  expect(before[2]).toMatchObject({ type: 'math', source: 'keyboard', latex: 'x^2' });
  expect(before[0]).toEqual(plane);
  expect(await board.count('image')).toBe(0);

  await panel.getByRole('button', { name: 'Добавить график' }).click();
  const field = panel.locator('math-field');
  await expect(field).toBeFocused();
  await page.evaluate(() => navigator.clipboard.writeText('a+x'));
  await page.keyboard.press('Control+v');
  const grip = panel.locator('.plane-graph-formula-grip');
  await expect(grip).toBeVisible();
  await grab(grip);
  await board.move(centerOf(target), 18);
  await expect(dropHint(page)).toHaveText('Построить график');
  await page.keyboard.press('Escape');
  await expect(dropHint(page)).toBeHidden();
  await page.mouse.up();
  expect(await board.elements()).toEqual(before);
  await expect(field).toBeVisible();

  await grab(grip);
  await board.move(centerOf(target), 18);
  await expect(dropHint(page)).toHaveText('Построить график');
  await page.mouse.up();
  const after = await board.elements();
  expect(after[0]).toEqual(plane);
  expect(after[1]).toMatchObject({
    graphs: [{ latex: 'a+x' }],
    parameters: { [graphParameterKey(after[1].graphs[0].id, 'a')]: DEFAULT_PARAMETER },
  });
  expect(after.slice(2)).toEqual(before.slice(2));
  await expect(field).toBeVisible();
});

test('перенос формулы, предпросмотр, отклонение и одна запись добавления', async ({ page }) => {
  const board = await open(page);
  const plane = { ...dropPlane(), locked: true };
  await seedPlanes(board, plane);
  const bad = await enterFormula(board, 'x^2+y^2=1', 270, 240);
  const source = await enterFormula(board, 'y=ax+b', 275, 420);
  const baseline = await board.elements();
  const hint = dropHint(page);
  const inside = { x: plane.x + 55, y: plane.y + 55 };

  await grabFormula(board, source);
  await board.move(inside, 12);
  await expect(hint).toHaveText('Построить график');
  await expect(hint).toHaveCSS('pointer-events', 'none');
  expect(await board.elements()).toEqual(baseline);
  // Считаем пиксели полупрозрачного синего графика вдали от границы и от формулы.
  const previewPixels = () =>
    board.canvas.evaluate(
      (canvas, frame) => {
        const ctx = (canvas as HTMLCanvasElement).getContext('2d')!;
        const dpr = ctx.canvas.width / ctx.canvas.clientWidth;
        const pixels = ctx.getImageData(frame.x * dpr, frame.y * dpr, frame.w * dpr, frame.h * dpr).data;
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 2] - pixels[i] > 45 && pixels[i] > 100 && pixels[i] < 195) count++;
        }
        return count;
      },
      { x: plane.x + 130, y: plane.y + 95, w: 205, h: 180 },
    );
  const origin = await board.state();
  expect(origin.camera).toEqual({ x: 0, y: 0, zoom: 1 });
  await expect.poll(previewPixels).toBeGreaterThan(20);

  const outside = { x: 350, y: 555 };
  await board.move(outside, 8);
  await expect(hint).toBeHidden();
  await expect.poll(previewPixels).toBe(0);
  await page.mouse.up();
  const afterMove = (await board.elements()).find((el) => el.id === source.id)!;
  expect(afterMove).not.toEqual(source);
  await page.keyboard.press('Control+z');
  await expect.poll(() => board.elements()).toEqual(baseline);

  await grabFormula(board, source);
  await board.move(inside, 8);
  await expect(hint).toHaveText('Построить график');
  await page.mouse.up();
  await expect(hint).toBeHidden();
  const added = await board.elements();
  expect(added.find((el) => el.id === source.id)).toEqual(source);
  expect(added[0]).toMatchObject({
    locked: true,
    settings: plane.settings,
    graphs: [{ latex: 'y=ax+b' }],
    parameters: {
      [graphParameterKey(added[0].graphs[0].id, 'a')]: DEFAULT_PARAMETER,
      [graphParameterKey(added[0].graphs[0].id, 'b')]: DEFAULT_PARAMETER,
    },
  });

  await grabFormula(board, bad);
  await board.move(inside, 12);
  await expect(hint).toHaveText('Этот тип уравнения пока не поддерживается');
  await page.mouse.up();
  await expect(hint).toBeHidden();
  expect(await board.elements()).toEqual(added);

  await grabFormula(board, source);
  await board.move(inside, 8);
  await expect(hint).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(hint).toBeHidden();
  await page.mouse.up();
  expect(await board.elements()).toEqual(added);
  await page.keyboard.press('Control+z');
  await expect.poll(() => board.elements()).toEqual(baseline);
  await page.keyboard.press('Control+y');
  await expect.poll(() => board.elements()).toEqual(added);
});

test('верхняя КП, лимиты и изменение цели во время жеста', async ({ page }) => {
  const board = await open(page);
  const front = dropPlane();
  const back = { ...front, id: 'back-plane', x: front.x - 75 };
  await seedPlanes(board, back, front);
  const source = await enterFormula(board, 'z+x', 255, 370);
  const hint = dropHint(page);
  const point = centerOf(front);
  const names = Array.from({ length: PARAMETER_LIMITS.count }, (_, i) => `a_{${i}}`);
  const updateFront = (count: number, latex: string) =>
    page.evaluate(
      ({ id, count, latex }) => {
        const app = (window as any).__doska;
        app.state.board.elements = app.state.board.elements.map((el: El) =>
          el.id !== id
            ? el
            : {
                ...el,
                settings: { ...el.settings, originX: 115 },
                graphs: Array.from({ length: count }, (_, i) => ({
                  id: 'existing-' + i,
                  latex,
                  color: '#235ccc',
                  width: 2,
                  style: 'solid',
                  visible: true,
                })),
              },
        );
        app.requestRender();
      },
      { id: front.id, count, latex },
    );
  await updateFront(GRAPH_LIMITS.count, '2');
  await grabFormula(board, source);
  await board.move(point, 10);
  await expect(hint).toHaveText('Достигнут лимит графиков');
  await updateFront(1, names.join('+'));
  await expect(hint).toHaveText('Построить график');
  await updateFront(1, 'z');
  await expect(hint).toHaveText('Построить график');
  await page.mouse.up();
  const [lower, upper, formula] = await board.elements();
  expect(lower).toEqual(back);
  expect(upper).toMatchObject({ settings: { originX: 115 }, graphs: [{ latex: 'z' }, { latex: 'z+x' }] });
  expect(formula).toEqual(source);
});

test('перетаскивание стилусом, касание и pointercancel при увеличении', async ({ page }) => {
  const board = await open(page);
  const plane = dropPlane();
  await seedPlanes(board, plane);
  const source = await enterFormula(board, 'x+10000', 280, 380);
  await page.evaluate(() => {
    const app = (window as any).__doska;
    app.state.camera = { x: 40, y: 80, zoom: 1.4 };
    app.requestRender();
  });
  const from = await board.screen(centerOf(source));
  const to = await board.screen({ x: plane.x + 100, y: plane.y + 100 });
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchCancel' | 'touchEnd', p?: { x: number; y: number }) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ ...p, id: 1 }] : [] });
  const hint = dropHint(page);
  await touch('touchStart', from);
  await touch('touchMove', to);
  await expect(hint).toHaveText('Построить график');
  const hintBox = (await hint.boundingBox())!;
  expect(hintBox.y + hintBox.height).toBeLessThan(to.y - 20);
  await touch('touchCancel');
  await expect(hint).toBeHidden();
  expect(await board.elements()).toEqual([plane, source]);

  await touch('touchStart', from);
  await touch('touchMove', to);
  await expect(hint).toHaveText('Построить график');
  await touch('touchEnd');
  await expect(hint).toBeHidden();
  expect((await board.elements())[0].graphs).toMatchObject([{ latex: 'x+10000' }]);

  const pen = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', at: { x: number; y: number }) =>
    cdp.send('Input.dispatchMouseEvent', {
      type,
      ...at,
      pointerType: 'pen',
      button: type === 'mouseMoved' ? 'none' : 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
    });
  await pen('mousePressed', from);
  await pen('mouseMoved', to);
  await expect(hint).toHaveText('Построить график');
  await pen('mouseReleased', to);
  await expect(hint).toBeHidden();
  expect((await board.elements())[0].graphs).toMatchObject([{ latex: 'x+10000' }, { latex: 'x+10000' }]);
});

test('загрузка математики, раннее отпускание и потеря захвата', async ({ page }) => {
  let releaseModule!: () => void;
  const load = new Promise<void>((resolve) => {
    releaseModule = resolve;
  });
  await page.route(/\/assets\/latex-syntax-[^/]+\.js$/, async (route) => {
    await load;
    await route.continue();
  });
  const board = await open(page);
  const plane = dropPlane();
  await seedPlanes(board, plane);
  const source = await enterFormula(board, '2x', 275, 420);
  const hint = dropHint(page);
  const point = centerOf(plane);
  const baseline = await board.elements();
  try {
    await grabFormula(board, source);
    await board.move(point, 8);
    await expect(hint).toHaveText('Проверяем формулу…');
    await page.mouse.up();
    await expect(hint).toBeHidden();
    expect(await board.elements()).toEqual(baseline);
  } finally {
    releaseModule();
  }

  await board.canvas.evaluate((canvas) => {
    canvas.addEventListener(
      'pointerdown',
      (event) => {
        canvas.dataset.dragPointer = String((event as PointerEvent).pointerId);
      },
      { once: true },
    );
  });
  await grabFormula(board, source);
  await board.move(point, 8);
  await expect(hint).toHaveText('Построить график');
  expect(await board.elements()).toEqual(baseline);
  await board.canvas.evaluate((canvas) => canvas.releasePointerCapture(Number(canvas.dataset.dragPointer)));
  await board.move({ x: point.x + 5, y: point.y });
  await expect(hint).toBeHidden();
  await page.mouse.up();
  expect(await board.elements()).toEqual(baseline);
});

test('рукописная формула получает свои переменные без остановки анимации соседнего графика', async ({ page }) => {
  const board = await open(page);
  const plane = {
    ...dropPlane(),
    graphs: [{ id: 'existing', latex: 'a', color: '#235ccc', width: 3, style: 'solid', visible: true }],
    parameters: { a: { ...DEFAULT_PARAMETER, value: 2 } },
  };
  const ink = {
    id: 'ink-formula',
    type: 'math',
    source: 'handwritten',
    x: 225,
    y: 380,
    w: 105,
    h: 48,
    color: '#171717',
    latex: 'a+x+b',
    math: 'a+x+b',
    strokes: [
      [
        { x: 0.1, y: 0.2, p: 0.5 },
        { x: 0.8, y: 0.8, p: 0.5 },
      ],
    ],
    inkWidth: 0.07,
  };
  await seedPlanes(board, plane, ink);
  await board.click(centerOf(plane));
  await page.getByRole('button', { name: 'Графики', exact: true }).click();
  await graphPanel(page).getByRole('button', { name: 'Запустить анимацию a' }).click();
  await page.keyboard.press('Escape');
  await grabFormula(board, ink);
  await board.move({ x: plane.x + 80, y: plane.y + 55 }, 10);
  await expect(dropHint(page)).toHaveText('Построить график');
  const plot = await board.screen({ x: plane.x + 210, y: plane.y + 32 });
  const curve = () =>
    board.canvas.evaluate((canvas, { x, y }) => {
      const cv = canvas as HTMLCanvasElement;
      const rect = cv.getBoundingClientRect();
      const dpr = cv.width / rect.width;
      const pixels = cv
        .getContext('2d')!
        .getImageData(
          Math.round((x - rect.left) * dpr),
          Math.round((y - rect.top) * dpr),
          1,
          Math.round(285 * dpr),
        ).data;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] === 35 && pixels[i + 1] === 92 && pixels[i + 2] === 204) return i / 4;
      }
      return -1;
    }, plot);
  const first = await curve();
  expect(first).toBeGreaterThan(0);
  await expect.poll(async () => Math.abs((await curve()) - first)).toBeGreaterThan(5);
  expect(await board.elements()).toEqual([plane, ink]);
  await page.mouse.up();
  await expect(dropHint(page)).toBeHidden();
  const [updated, original] = await board.elements();
  expect(original).toEqual(ink);
  expect(updated.graphs).toMatchObject([plane.graphs[0], { latex: ink.latex }]);
  expect(updated.parameters).toEqual({
    a: plane.parameters.a,
    [graphParameterKey(updated.graphs[1].id, 'a')]: DEFAULT_PARAMETER,
    [graphParameterKey(updated.graphs[1].id, 'b')]: DEFAULT_PARAMETER,
  });
  const after = await curve();
  await expect.poll(async () => Math.abs((await curve()) - after)).toBeGreaterThan(5);
});
