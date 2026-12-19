import { expect, test, type Page } from '@playwright/test';
import { Board } from './fixtures';
import pack from '../src/math/model-pack.json';
import { graphParameterKey } from '../src/coordinate-plane-parameters';

type Answer = { latex: string | null; delay?: number; error?: boolean };

async function mockModel(page: Page, answers: Answer[], installedInitially = true) {
  await page.evaluate(
    ({ files, answers: script, installedInitially }) => {
      const state = { copied: [] as string[], inks: [] as number[], png: '' };
      Object.assign(window, { mathTest: state });
      const WorkerImpl = window.Worker;
      const fakeWorker = class extends EventTarget {
        onmessage: ((event: MessageEvent) => void) | null = null;
        onerror: (() => void) | null = null;
        postMessage(message: { type: string; id: number; strokes: unknown[] }) {
          if (message.type === 'init') {
            queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data: { type: 'initialized' } })));
          } else if (message.type === 'run') {
            state.inks.push(message.strokes.length);
            const result = script.shift() ?? { latex: '1+1' };
            setTimeout(
              () =>
                this.dispatchEvent(
                  new MessageEvent('message', {
                    data: { type: result.error ? 'error' : 'result', id: message.id, latex: result.latex },
                  }),
                ),
              result.delay ?? 0,
            );
          }
        }
        terminate() {}
      };
      window.Worker = function (source: string | URL, options?: WorkerOptions) {
        return options?.name === 'abax-math-recognition' ? new fakeWorker() : new WorkerImpl(source, options);
      } as unknown as typeof Worker;
      let installed = installedInitially;
      Object.assign(window, {
        doskaAPI: {
          mathModelStatus: async () => installed,
          mathModelRemove: async () => {
            installed = false;
          },
          mathModelFile: async (index: number, download: boolean) => {
            if (!installed && !download) throw new Error('Файл модели недоступен');
            if (download && index === files.length - 1) installed = true;
            return new ArrayBuffer(files[index].size);
          },
          mathModelWasm: async () => new ArrayBuffer(1),
          copyText: async (value: string) => {
            state.copied.push(value);
          },
          exportPng: async (value: string) => {
            state.png = value;
          },
        },
      });
    },
    { files: pack.files, answers, installedInitially },
  );
}

async function activate(page: Page) {
  await page.locator('.tool[data-tool="handwrittenMath"]').click();
  const handwriting = page.getByRole('button', { name: /Рукописный ввод/ });
  await expect(handwriting.getByText('Доступно офлайн')).toBeVisible();
  await handwriting.click();
  await expect(page.getByText('Запуск модели…')).toBeHidden();
}
const controls = (page: Page) => page.locator('.math-input-panel');

test('рукописная формула строит график, а ПП принимает и исправляет распознанное выражение', async ({ page }, info) => {
  const board = new Board(page);
  await page.addInitScript(() => {
    localStorage.setItem('abax.tips-disabled', '1');
    localStorage.setItem('doska.settings', JSON.stringify({ animationMode: 'off' }));
  });
  await board.open('/', 'select');
  await mockModel(
    page,
    [{ latex: 'y=ax^2' }, { latex: 'x+b' }, { latex: 'x+b' }, { latex: String.raw`\frac{1}{x-a}` }],
    false,
  );
  await page.locator('.tool[data-tool="handwrittenMath"]').click();
  await page.getByRole('button', { name: /Рукописный ввод/ }).click();
  await page.locator('.math-model-popup').getByRole('button', { name: 'Скачать' }).click();
  await expect(page.locator('.math-model-popup')).toBeHidden();
  await board.drag([{ x: 290, y: 380 }, { x: 322, y: 354 }, { x: 350, y: 388 }]);
  await controls(page).getByRole('button', { name: 'Преобразовать' }).click();
  const [source] = await board.elements();
  expect(source).toMatchObject({ type: 'math', source: 'handwritten', latex: 'y=ax^2' });
  await board.quickMenu.getByRole('button', { name: 'Действия с графиком' }).click();
  await board.quickMenu.getByRole('button', { name: 'Построить график' }).click();
  await expect.poll(() => board.count('coordinatePlane')).toBe(1);
  const graphTrigger = page.getByRole('button', { name: 'Графики', exact: true });
  const triggerBox = (await graphTrigger.boundingBox())!;
  await page.mouse.move(triggerBox.x + triggerBox.width / 2, triggerBox.y + triggerBox.height / 2);
  await graphTrigger.click();
  const panel = page.getByRole('dialog', { name: 'Графики', exact: true });
  await panel.getByRole('button', { name: 'Добавить график' }).click();
  await panel.getByRole('tab', { name: 'От руки' }).click();
  const pad = panel.getByLabel('Поле для рукописной формулы');
  const field = panel.locator('math-field');
  const save = panel.getByRole('button', { name: 'Сохранить' });
  const fieldValue = () => field.evaluate((el) => (el as HTMLElement & { value: string }).value);
  const pencil = panel.getByRole('button', { name: 'Карандаш' });
  const undo = panel.getByRole('button', { name: 'Отменить действие' });
  const redo = panel.getByRole('button', { name: 'Повторить действие' });
  async function write() {
    await expect(pad).toBeVisible();
    const box = (await pad.boundingBox())!;
    await page.mouse.move(box.x + 30, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + 70, box.y + 20, { steps: 8 });
    await page.mouse.move(box.x + 110, box.y + 44, { steps: 8 });
    await page.mouse.up();
    await expect(save).toBeEnabled();
  }
  await expect(field).toBeVisible();
  await expect(pencil).toHaveAttribute('aria-pressed', 'true');
  await write();
  expect(await fieldValue()).toBe('x+b');
  await panel.getByRole('button', { name: 'Ластик' }).click();
  await pad.click({ position: { x: 30, y: 40 } });
  await expect.poll(fieldValue).toBe('');
  await undo.click();
  await expect.poll(fieldValue).toBe('x+b');
  await redo.click();
  await expect.poll(fieldValue).toBe('');
  await pencil.click();
  await write();
  const recognized = await fieldValue();
  expect(recognized).toContain('frac');
  await page.screenshot({ path: info.outputPath('handwritten-graph.png'), animations: 'disabled' });
  await panel.getByRole('button', { name: 'Очистить' }).click();
  await expect(field).toBeVisible();
  await expect(save).toBeDisabled();
  await undo.click();
  await expect(save).toBeEnabled();
  const restored = await fieldValue();
  await panel.getByRole('tab', { name: 'Клавиатура' }).click();
  await expect(pad).toBeHidden();
  expect(await fieldValue()).toBe(restored);
  expect(await board.count('math')).toBe(1);
  await field.press('Control+a');
  await page.keyboard.type('bx+3');
  await save.click();
  await expect(field).toHaveCount(0);
  const [unchanged, plane] = await board.elements();
  expect(unchanged).toEqual(source);
  expect(plane.graphs).toMatchObject([{ latex: 'y=ax^2' }, { latex: 'bx+3' }]);
  expect(plane.parameters).toMatchObject({
    [graphParameterKey(plane.graphs[0].id, 'a')]: { value: 1 },
    [graphParameterKey(plane.graphs[1].id, 'b')]: { value: 1 },
  });
});

test('предлагает скачать модель рядом с инструментом и ждёт подтверждения', async ({ page }) => {
  let downloads = 0;
  await page.route('https://huggingface.co/**', (route) => route.fulfill({ status: 503, body: '' }));
  await page.route('**/math-model/**', (route) => {
    downloads++;
    return route.abort();
  });
  const board = new Board(page);
  await board.open('/', null);
  const tool = page.locator('.tool[data-tool="handwrittenMath"]');
  const toolbar = page.locator('#toolbar');
  const popup = page.getByRole('dialog', {
    name: 'Рукописные формулы используют локальную модель для распознавания. Скачать модель?',
  });
  await tool.click();
  await page.getByRole('button', { name: /Рукописный ввод/ }).click();
  await expect(popup).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Скачать' })).toBeEnabled();
  await expect(popup).toContainText(
    'Модель будет скачана один раз и будет храниться в локальном хранилище браузера (IndexedDB).',
  );
  await expect
    .poll(async () => {
      const toolBox = (await tool.boundingBox())!;
      const barBox = (await toolbar.boundingBox())!;
      const popupBox = (await popup.boundingBox())!;
      return (
        popupBox.x > barBox.x + barBox.width &&
        Math.abs(popupBox.y + popupBox.height / 2 - (toolBox.y + toolBox.height / 2)) < 0.5
      );
    })
    .toBe(true);
  await expect(controls(page)).toBeHidden();
  await page.setViewportSize({ width: 360, height: 740 });
  await expect
    .poll(async () => {
      const bar = (await toolbar.boundingBox())!;
      const menu = (await popup.boundingBox())!;
      return menu.x >= bar.x + bar.width && menu.x + menu.width <= 360;
    })
    .toBe(true);
  await popup.getByRole('button', { name: 'Отмена' }).click();
  await expect(popup).toBeHidden();
  expect((await board.state()).tool).toBe('select');
  expect(downloads).toBe(0);

  await page.setViewportSize({ width: 1440, height: 900 });
  await board.loadToolbarPosition('top');
  await tool.click();
  await page.getByRole('button', { name: /Рукописный ввод/ }).click();
  const download = popup.getByRole('button', { name: 'Скачать' });
  await expect(download).toBeEnabled();
  const topBar = (await toolbar.boundingBox())!;
  expect((await popup.boundingBox())!.y).toBeGreaterThan(topBar.y + topBar.height);
  await download.click();
  await expect(popup.getByRole('status')).toHaveText('Не удалось скачать модель распознавания');
  expect(downloads).toBe(1);
});

test('штрихи, превью, копирование, экспорт, повторное редактирование и история', async ({ page }) => {
  const board = new Board(page);
  await page.addInitScript(() => localStorage.setItem('doska.settings', JSON.stringify({ animationMode: 'off' })));
  await board.open('/', null);
  await mockModel(page, [{ latex: 'x^2' }, { latex: '\\frac{1}{2}' }, { latex: 'x^3' }]);
  await activate(page);

  await board.drag(
    [
      { x: 450, y: 320 },
      { x: 505, y: 375 },
    ],
    { steps: 3 },
  );
  const panel = controls(page);
  await expect(panel.locator('img')).toHaveAttribute('alt', 'x^(2)');
  const firstCenter = (await panel.boundingBox())!.x;
  await board.drag(
    [
      { x: 530, y: 370 },
      { x: 665, y: 360 },
    ],
    { steps: 3 },
  );
  await expect(panel.locator('img')).toHaveAttribute('alt', '(1)/(2)');
  expect((await panel.boundingBox())!.x).toBeGreaterThan(firstCenter);
  expect(await board.count()).toBe(0);

  await panel.getByRole('button', { name: 'Преобразовать' }).click();
  const [initial] = await board.elements();
  expect(initial).toMatchObject({ type: 'math', latex: '\\frac{1}{2}', math: '(1)/(2)' });
  expect(initial.strokes).toHaveLength(2);
  expect(await page.evaluate(() => (window as any).mathTest.inks)).toEqual([1, 2]);

  const menu = board.quickMenu.locator('details').filter({ has: page.getByRole('button', { name: 'Копировать формулу как' }) });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const motion = await menu.evaluate((details: HTMLDetailsElement) => {
    const list = details.querySelector('.qm-math-formats')!;
    details.open = true;
    const wasDisabled = document.body.classList.contains('no-ui-anim');
    document.body.classList.add('no-ui-anim');
    const disabled = getComputedStyle(list).animationName;
    document.body.classList.remove('no-ui-anim');
    const enabled = getComputedStyle(list).animationName;
    const delays = Array.from(list.children, (item) => getComputedStyle(item).animationDelay);
    document.body.classList.toggle('no-ui-anim', wasDisabled);
    details.open = false;
    return { disabled, enabled, delays };
  });
  expect(motion).toEqual({ disabled: 'none', enabled: 'ui-pop', delays: ['0.045s', '0.09s', '0.135s'] });

  for (const label of ['Math', 'LaTeX', 'MathML']) {
    await board.quickMenu.getByRole('button', { name: 'Копировать формулу как' }).click();
    await board.quickMenu.getByRole('button', { name: label, exact: true }).click();
  }
  expect(await page.evaluate(() => (window as any).mathTest.copied)).toEqual([
    initial.math,
    initial.latex,
    initial.mathml,
  ]);

  await page.keyboard.press('Control+e');
  const hasExportInk = () =>
    page.evaluate(async () => {
      const png = (window as any).mathTest.png;
      if (!png) return false;
      const img = new Image();
      img.src = png;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return ctx
        .getImageData(0, 0, canvas.width, canvas.height)
        .data.some((value, i, rgba) => i % 4 === 3 && value > 100 && rgba[i - 1] < 130);
    });
  await expect.poll(hasExportInk).toBe(true);

  const center = { x: initial.x + initial.w / 2, y: initial.y + initial.h / 2 };
  await board.drag([center, { x: center.x + 30, y: center.y + 20 }]);
  const [moved] = await board.elements();
  expect(moved.x).toBeCloseTo(initial.x + 30);
  expect(moved.y).toBeCloseTo(initial.y + 20);
  const corner = { x: moved.x + moved.w, y: moved.y + moved.h };
  await board.drag([corner, { x: corner.x + 30, y: corner.y + 45 }]);
  const [original] = await board.elements();
  expect(original.w).toBeGreaterThan(moved.w);
  expect(original.strokes).toEqual(initial.strokes);

  await board.quickMenu.getByRole('button', { name: 'Редактировать', exact: true }).click();
  await board.quickMenu.getByRole('button', { name: 'Редактировать от руки' }).click();
  await expect(panel.locator('img')).toHaveAttribute('alt', '(1)/(2)');
  await panel.getByRole('button', { name: 'Очистить' }).click();
  await expect(panel.getByRole('button', { name: 'Преобразовать' })).toBeDisabled();
  await panel.getByRole('button', { name: 'Отмена' }).click();
  expect(await board.elements()).toEqual([original]);

  await board.quickMenu.getByRole('button', { name: 'Редактировать', exact: true }).click();
  await board.quickMenu.getByRole('button', { name: 'Редактировать от руки' }).click();
  await board.drag(
    [
      { x: 680, y: 360 },
      { x: 708, y: 361 },
    ],
    { steps: 3 },
  );
  await expect(panel.locator('img')).toHaveAttribute('alt', 'x^(3)');
  await panel.getByRole('button', { name: 'Преобразовать' }).click();
  const [updated] = await board.elements();
  expect(updated).toMatchObject({ id: original.id, latex: 'x^3' });
  expect(updated.strokes).toHaveLength(3);
  await page.locator('#btn-undo').click();
  expect(await board.elements()).toEqual([original]);
  await page.locator('#btn-redo').click();
  expect(await board.elements()).toEqual([updated]);
  await board.saved();
  await page.reload();
  await board.ready();
  expect(await board.elements()).toEqual([updated]);
});

test('кнопки и клавиши восстанавливают штрихи, ластик и ПКМ стирают их', async ({ page }) => {
  const board = new Board(page);
  await board.open('/', null);
  await mockModel(page, []);
  await board.rect(240, 240, 300, 275);
  await activate(page);
  const tools = page.locator('.math-frame-tools');
  const undo = tools.getByRole('button', { name: 'Отменить действие' });
  const redo = tools.getByRole('button', { name: 'Повторить действие' });
  const pen = tools.getByRole('button', { name: 'Карандаш' });
  const eraser = tools.getByRole('button', { name: 'Ластик' });
  const inkCounts = () => page.evaluate(() => (window as any).mathTest.inks);
  const a = [
    { x: 450, y: 320 },
    { x: 500, y: 320 },
  ];
  const b = [
    { x: 460, y: 350 },
    { x: 490, y: 350 },
  ];
  await expect(tools).toBeHidden();
  await page.keyboard.press('Control+z');
  expect(await board.count()).toBe(1);
  await board.drag(a);
  await expect.poll(inkCounts).toEqual([1]);
  await expect(pen).toHaveAttribute('aria-pressed', 'true');
  await expect(redo).toBeDisabled();
  const left = (await undo.boundingBox())!;
  const right = (await eraser.boundingBox())!;
  expect(left.x).toBeLessThan(a[0].x);
  expect(right.x).toBeGreaterThan(a[1].x);
  expect(left.y).toBeCloseTo(right.y);
  expect(left.y + left.height).toBeLessThan(a[0].y);

  await page.keyboard.press('Control+z');
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();
  await page.keyboard.press('Control+y');
  await expect.poll(inkCounts).toEqual([1, 1]);
  await board.drag(b);
  await expect.poll(inkCounts).toEqual([1, 1, 2]);

  const start = await board.screen({ x: 475, y: 300 });
  const end = await board.screen({ x: 475, y: 365 });
  await page.mouse.move(start.x, start.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(end.x, end.y);
  await page.mouse.up({ button: 'right' });
  await expect(controls(page)).toBeHidden();
  await expect(tools).toBeVisible();
  await expect(pen).toHaveAttribute('aria-pressed', 'true');
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();
  await undo.click();
  await expect.poll(inkCounts).toEqual([1, 1, 2, 2]);
  await page.keyboard.press('Control+Shift+z');
  await expect(controls(page)).toBeHidden();
  await undo.click();
  await redo.click();
  await expect(controls(page)).toBeHidden();
  await undo.click();

  await eraser.click();
  await expect(eraser).toHaveAttribute('aria-pressed', 'true');
  const secondStroke = await board.screen({ x: 475, y: 350 });
  await page.mouse.click(secondStroke.x, secondStroke.y);
  await expect.poll(async () => (await inkCounts()).at(-1)).toBe(1);
  await undo.click();
  await pen.click();
  await expect(pen).toHaveAttribute('aria-pressed', 'true');
  await board.drag([
    { x: 520, y: 330 },
    { x: 545, y: 335 },
  ]);
  await expect(redo).toBeDisabled();
  await expect(controls(page).getByRole('button', { name: 'Преобразовать' })).toBeEnabled();
  await controls(page).getByRole('button', { name: 'Преобразовать' }).click();
  await expect(tools).toBeHidden();
  const elements = await board.elements();
  expect(elements).toHaveLength(2);
  expect(elements.find((el) => el.type === 'math')?.strokes).toHaveLength(3);
  await page.keyboard.press('Control+z');
  expect(await board.count()).toBe(1);
});

test.describe('формула на сенсорном экране', () => {
  test.use({ hasTouch: true });
  test('показывает ошибку, повтор и панель над нижним краем', async ({ page, context }) => {
    const board = new Board(page);
    await board.open('/', null);
    await mockModel(page, [{ latex: null, error: true }, { latex: '1+2' }]);
    await activate(page);
    const canvas = (await board.canvas.boundingBox())!;
    const x = canvas.x + 450;
    const y = canvas.y + canvas.height - 30;
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 70, y: y - 5 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const panel = controls(page);
    await expect(panel.getByText('Не удалось распознать формулу.')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Преобразовать' })).toBeDisabled();
    expect((await panel.boundingBox())!.y + (await panel.boundingBox())!.height).toBeLessThan(y - 5);
    await panel.getByRole('button', { name: 'Повторить' }).click();
    await expect(panel.locator('img')).toHaveAttribute('alt', '1+2');
    await panel.getByRole('button', { name: 'Преобразовать' }).click();
    expect((await board.elements())[0]).toMatchObject({ type: 'math', latex: '1+2' });
  });
});
