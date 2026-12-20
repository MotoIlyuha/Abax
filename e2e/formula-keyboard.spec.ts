import { expect, test, type Page } from '@playwright/test';
import { Board } from './fixtures';

const tool = (page: Page) => page.locator('#toolbar [data-tool="handwrittenMath"]');
const editor = (page: Page) => page.getByRole('region', { name: 'Редактор формулы' });
const field = (page: Page) => editor(page).locator('math-field');

async function selectKeyboard(page: Page) {
  await tool(page).click();
  await page.getByRole('button', { name: /Клавиатурный ввод/ }).click();
}

async function pasteLatex(page: Page, latex: string) {
  await page.evaluate((value) => navigator.clipboard.writeText(value), latex);
  await page.keyboard.press('Control+v');
}

test('выбор режима, редактирование, буфер обмена, сохранение и история без UniMERNet', async ({ page }) => {
  const board = new Board(page);
  const modelRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/math-model/')) modelRequests.push(request.url());
  });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await board.open('/', 'pen');

  await tool(page).focus();
  await page.keyboard.press('Enter');
  const picker = page.getByRole('dialog', { name: 'Добавить формулу' });
  await expect(picker).toBeVisible();
  await expect(picker.getByText('Требуется однократное скачивание модели')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(picker.getByRole('button', { name: /Рукописный ввод/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await expect(tool(page)).toBeFocused();
  expect((await board.state()).tool).toBe('pen');
  await tool(page).click();
  await expect(picker).toBeVisible();
  await page.mouse.click(450, 270);
  await expect(picker).toBeHidden();
  expect((await board.state()).tool).toBe('pen');

  await selectKeyboard(page);
  await page.mouse.click(480, 285);
  await expect(field(page)).toBeFocused();
  const toggle = editor(page).getByRole('button', { name: 'Клавиатура' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(field(page)).toBeFocused();
  await expect(editor(page).getByRole('button', { name: 'Вставить' })).toBeDisabled();
  await page.keyboard.type('p');
  expect(await board.count()).toBe(0);
  expect((await board.state()).tool).toBe('handwrittenMath');
  await editor(page).getByRole('button', { name: 'Очистить' }).click();
  await expect(field(page)).toBeFocused();
  await pasteLatex(page, String.raw`\frac{1}{\placeholder{}}`);
  await expect(editor(page).getByRole('button', { name: 'Вставить' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(editor(page)).toBeHidden();

  await selectKeyboard(page);
  await page.mouse.click(480, 285);
  await expect(field(page)).toBeFocused();
  await pasteLatex(page, String.raw`\frac{1}{2}+\sqrt{x^2}`);
  await expect(editor(page).locator('img')).toHaveAttribute('alt', '(1)/(2)+√(x^(2))');
  await page.keyboard.press('Control+Enter');
  const [created] = await board.elements();
  expect(created).toMatchObject({ type: 'math', source: 'keyboard', math: '(1)/(2)+√(x^(2))' });
  expect(created.strokes).toBeUndefined();

  for (const [label, output] of [
    ['Math', created.math],
    ['LaTeX', created.latex],
    ['MathML', created.mathml],
  ]) {
    await board.quickMenu.getByRole('button', { name: 'Копировать формулу как' }).click();
    const formats = board.quickMenu.locator('.qm-math-copy-formats');
    await formats.evaluate(async (menu) => {
      await Promise.all(menu.getAnimations({ subtree: true }).map((animation) => animation.finished));
    });
    const options = await formats.getByRole('button').all();
    const positions = await Promise.all(options.map((option) => option.boundingBox()));
    expect(positions[0]!.y).toBe(positions[1]!.y);
    expect(positions[1]!.x).toBeGreaterThan(positions[0]!.x);
    expect((await formats.boundingBox())!.y).toBeLessThan((await board.quickMenu.boundingBox())!.y);
    await board.quickMenu.getByRole('button', { name: label, exact: true }).click();
    await expect
      .poll(() => page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n')))
      .toBe(output);
  }
  await board.quickMenu.getByRole('button', { name: 'Редактировать' }).click();
  await expect(editor(page).locator('img')).toHaveAttribute('alt', created.math);
  await page.keyboard.press('Control+a');
  await page.keyboard.type('x+1');
  await editor(page).getByRole('button', { name: 'Отмена' }).click();
  expect(await board.elements()).toEqual([created]);

  await board.quickMenu.getByRole('button', { name: 'Редактировать' }).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Control+a');
  await pasteLatex(page, String.raw`\begin{cases}x=1\\y=2\end{cases}`);
  await expect(editor(page).getByRole('button', { name: 'Сохранить' })).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeVisible();
  await editor(page).getByRole('button', { name: 'Сохранить' }).click();
  const [edited] = await board.elements();
  expect(edited).toMatchObject({ id: created.id, source: 'keyboard', h: created.h, y: created.y });
  expect(edited.x + edited.w / 2).toBeCloseTo(created.x + created.w / 2);
  expect(edited.math).toContain('x=1');
  await page.locator('#btn-undo').click();
  expect(await board.elements()).toEqual([created]);
  await page.locator('#btn-redo').click();
  expect(await board.elements()).toEqual([edited]);

  await board.saved();
  await page.reload();
  await board.ready();
  expect(await board.elements()).toEqual([edited]);
  expect(modelRequests).toEqual([]);
});

test('быстрый ввод вставляет шаблоны у курсора и сохраняет формулу', async ({ page }) => {
  const board = new Board(page);
  await board.open('/', 'pen');
  await selectKeyboard(page);
  await page.mouse.click(480, 285);
  await expect(field(page)).toBeFocused();
  const shortcuts = editor(page).getByRole('group', { name: 'Быстрый ввод формул' });
  const toggle = editor(page).getByRole('button', { name: 'Клавиатура' });

  await expect(shortcuts.locator('.math-keyboard-shortcut-row').nth(0).getByRole('button')).toHaveText([
    'a⁄b',
    'xⁿ',
    '√x',
    'log',
    'xₙ',
  ]);
  await expect(shortcuts.locator('.math-keyboard-shortcut-row').nth(1).getByRole('button')).toHaveText([
    'sin',
    'cos',
    'tg',
    'ctg',
  ]);

  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.type('1+x');
  await page.keyboard.press('ArrowLeft');
  await shortcuts.getByRole('button', { name: 'Квадратный корень' }).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('y');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await shortcuts.getByRole('button', { name: 'Степень' }).press('Enter');
  await expect(field(page)).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.type('2');
  await expect(editor(page).locator('img')).toHaveAttribute('alt', '1+√(y^(2))x');
  await page.keyboard.press('Control+Enter');
  await expect(shortcuts).toBeHidden();
  const [created] = await board.elements();
  expect(created).toMatchObject({ type: 'math', source: 'keyboard', latex: String.raw`1+\sqrt{y^2}x` });

  await board.quickMenu.getByRole('button', { name: 'Редактировать' }).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('End');
  await shortcuts.getByRole('button', { name: 'Нижний индекс' }).click();
  await page.keyboard.type('3');
  await expect(editor(page).locator('img')).toBeVisible();
  await editor(page).getByRole('button', { name: 'Сохранить' }).click();
  expect((await board.elements())[0]).toMatchObject({ id: created.id, latex: String.raw`1+\sqrt{y^2}x_3` });
});

test('логарифм и тригонометрические функции вставляются и отображаются', async ({ page }) => {
  const board = new Board(page);
  await board.open('/', 'pen');
  await selectKeyboard(page);
  await page.mouse.click(480, 285);
  const shortcuts = editor(page).getByRole('group', { name: 'Быстрый ввод формул' });
  for (const label of ['Синус', 'Косинус', 'Тангенс', 'Котангенс']) {
    await shortcuts.getByRole('button', { name: label, exact: true }).click();
    await page.keyboard.type('x');
    await expect(editor(page).getByRole('button', { name: 'Вставить' })).toBeEnabled();
    await editor(page).getByRole('button', { name: 'Очистить' }).click();
  }
  await shortcuts.getByRole('button', { name: 'Логарифм' }).click();
  await page.keyboard.type('2');
  await page.keyboard.press('Tab');
  await page.keyboard.type('8');
  await expect(editor(page).getByRole('button', { name: 'Вставить' })).toBeEnabled();
  await editor(page).getByRole('button', { name: 'Вставить' }).click();
  expect((await board.elements())[0]).toMatchObject({ type: 'math', source: 'keyboard' });
});

test('ошибка и отмена загрузки модели оставляют клавиатурный режим доступным', async ({ page }) => {
  const board = new Board(page);
  await board.open('/', null);
  await page.route('https://huggingface.co/**', (route) => route.fulfill({ status: 503, body: '' }));
  await page.route('**/math-model/**', (route) => route.fulfill({ status: 503, body: '' }));
  await tool(page).click();
  await page.getByRole('button', { name: /Рукописный ввод/ }).click();
  const prompt = page.getByRole('dialog', {
    name: 'Рукописные формулы используют локальную модель для распознавания. Скачать модель?',
  });
  await expect(prompt.getByText(/в локальном хранилище браузера/)).toBeVisible();
  const download = prompt.getByRole('button', { name: 'Скачать', exact: true });
  await download.click();
  await expect(prompt.getByRole('status')).toHaveText('Не удалось скачать модель распознавания');
  await page.unroute('**/math-model/**');
  await page.route('**/math-model/**', async (route) => {
    await page.getByRole('button', { name: 'Отменить загрузку' }).waitFor({ state: 'hidden' });
    await route.abort().catch(() => {});
  });
  await download.click();
  await prompt.getByRole('button', { name: 'Отменить загрузку' }).click();
  await expect(prompt).toBeHidden();
  await expect.poll(async () => (await board.state()).tool).toBe('select');
  await selectKeyboard(page);
  await page.mouse.click(510, 300);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('2+3');
  await expect(editor(page).getByRole('button', { name: 'Вставить' })).toBeEnabled();
});

test.describe('сенсорный экран', () => {
  test.use({ hasTouch: true, viewport: { width: 700, height: 740 } });

  test('кнопки доступны над виртуальной клавиатурой на узком экране', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    const board = new Board(page);
    await board.open('/', 'pen');
    await page.getByRole('button', { name: 'Скрыть советы до конца сеанса' }).click();
    await selectKeyboard(page);
    await page.touchscreen.tap(200, 300);
    const keyboard = page.locator('.ML__keyboard.is-visible');
    const shortcuts = editor(page).getByRole('group', { name: 'Быстрый ввод формул' });
    await expect(keyboard).toBeVisible();
    await expect(shortcuts.getByRole('button')).toHaveCount(9);
    for (const control of await shortcuts.getByRole('button').all()) {
      await expect(control).toBeInViewport({ ratio: 1 });
    }
    await shortcuts.getByRole('button', { name: 'Дробь' }).tap();
    await expect(field(page)).toBeFocused();
    await expect(keyboard).toBeVisible();
    await page.keyboard.type('1');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.type('2');
    await expect(editor(page).locator('img')).toHaveAttribute('alt', '(1)/(2)');
    await page.keyboard.press('Escape');
    await expect(keyboard).toHaveCount(0);
    await expect(shortcuts).toBeVisible();
  });

  test('клавиатура открывается по касанию на масштабированном холсте', async ({ page }) => {
    const board = new Board(page);
    await board.open('/', null);
    await page.keyboard.press('Equal');
    await board.settleCamera();
    const cam = (await board.state()).camera;
    expect(cam.zoom).toBeGreaterThan(1);
    await selectKeyboard(page);
    const canvas = (await board.canvas.boundingBox())!;
    const x = canvas.x + 290;
    const y = canvas.y + 285;
    await page.touchscreen.tap(x, y);
    const keyboard = page.locator('.ML__keyboard.is-visible');
    await expect(keyboard).toBeVisible();
    await expect(editor(page).getByRole('button', { name: 'Клавиатура' })).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(keyboard).toHaveCount(0);
    await expect(editor(page)).toBeVisible();
    await page.keyboard.type('123');
    await editor(page).getByRole('button', { name: 'Вставить' }).click();
    const [created] = await board.elements();
    expect(created.x).toBeCloseTo(cam.x + (x - canvas.x) / cam.zoom);
    expect(created.y).toBeCloseTo(cam.y + (y - canvas.y) / cam.zoom);
  });
});
