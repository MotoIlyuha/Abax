import { expect, test, type Page } from '@playwright/test';
import { Board } from './fixtures';
import { GRAPH_LIMITS } from '../src/coordinate-plane-graphs';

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
  await board.quickMenu.getByRole('button', { name: 'Построить график', exact: true }).click();
}

async function pickExisting(board: Board) {
  await board.quickMenu.locator('.qm-math-graph summary').click();
  await board.quickMenu.getByRole('button', { name: 'Добавить на существующую координатную плоскость' }).click();
}

test('клавиатурная формула, размещение, история, сохранение и удаление оригинала', async ({ page }, info) => {
  const board = await open(page);
  const source = await enterFormula(board, 'y=ax^2', 325, 360);
  await build(board);
  await expect.poll(() => board.count('coordinatePlane')).toBe(1);
  const [original, plane] = await board.elements();
  expect(original).toEqual(source);
  expect(plane).toMatchObject({
    type: 'coordinatePlane',
    graphs: [{ latex: 'y=ax^2' }],
    parameters: { a: { value: 1 } },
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
  expect(updated.parameters).toMatchObject({ a: { value: 1 } });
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
