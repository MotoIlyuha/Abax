import { expect, test, type Page } from '@playwright/test';
import { Board } from './fixtures';
import pack from '../src/math/model-pack.json';

type Answer = { latex: string | null; delay?: number; error?: boolean };

async function mockModel(page: Page, answers: Answer[]) {
  await page.evaluate(
    ({ files, answers: script }) => {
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
      let installed = true;
      Object.assign(window, {
        doskaAPI: {
          mathModelStatus: async () => installed,
          mathModelRemove: async () => {
            installed = false;
          },
          mathModelFile: async (index: number) => new ArrayBuffer(files[index].size),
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
    { files: pack.files, answers },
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

  for (const label of ['Math', 'LaTeX', 'MathML']) {
    await board.quickMenu.getByText('Копировать как').click();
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

  await board.quickMenu.getByText('Редактировать', { exact: true }).click();
  await board.quickMenu.getByRole('button', { name: 'Редактировать от руки' }).click();
  await expect(panel.locator('img')).toHaveAttribute('alt', '(1)/(2)');
  await panel.getByRole('button', { name: 'Очистить' }).click();
  await expect(panel.getByRole('button', { name: 'Преобразовать' })).toBeDisabled();
  await panel.getByRole('button', { name: 'Отмена' }).click();
  expect(await board.elements()).toEqual([original]);

  await board.quickMenu.getByText('Редактировать', { exact: true }).click();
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

test('клавиатурная правка отключает устаревшие штрихи, удаление модели сохраняет формулу', async ({ page }) => {
  const board = new Board(page);
  await board.open('/', null);
  await mockModel(page, [{ latex: 'x^2' }]);
  await activate(page);
  await board.drag([
    { x: 480, y: 300 },
    { x: 520, y: 325 },
  ]);
  await controls(page).getByRole('button', { name: 'Преобразовать' }).click();
  const [original] = await board.elements();
  expect(original.strokes).toHaveLength(1);

  await board.quickMenu.getByText('Редактировать', { exact: true }).click();
  await board.quickMenu.getByRole('button', { name: 'Редактировать с клавиатуры' }).click();
  const editor = page.getByRole('region', { name: 'Редактор формулы' });
  await expect(editor.locator('img')).toHaveAttribute('alt', original.math);
  await page.keyboard.press('Control+a');
  await page.keyboard.type('2+3');
  await expect(editor.locator('img')).toHaveAttribute('alt', '2+3');
  await editor.getByRole('button', { name: 'Сохранить' }).click();
  const [updated] = await board.elements();
  expect(updated).toMatchObject({ id: original.id, source: 'handwritten', latex: '2+3' });
  expect(updated.strokes).toBeUndefined();
  await board.quickMenu.getByText('Редактировать', { exact: true }).click();
  await expect(board.quickMenu.getByRole('button', { name: 'Редактировать от руки' })).toBeDisabled();

  await page.locator('#btn-undo').click();
  expect(await board.elements()).toEqual([original]);
  await page.keyboard.press('Control+Comma');
  const settings = page.locator('#settings-dialog');
  await settings.getByRole('button', { name: 'Распознавание формул' }).click();
  const remove = settings.getByRole('button', { name: 'Удалить модель' });
  await expect(settings.getByText('Модель готова к распознаванию')).toBeVisible();
  await remove.click();
  await settings.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(settings.getByText('Модель готова к распознаванию')).toBeVisible();
  await remove.click();
  await settings.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(settings.getByText('Модель не скачана')).toBeVisible();
  expect(await board.elements()).toEqual([original]);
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
