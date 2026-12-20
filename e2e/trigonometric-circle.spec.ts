import { expect, test, type Page } from '@playwright/test';
import { trigMathToBoard } from '../src/trigonometric-circle-math';
import type { TrigonometricCircleEl } from '../src/types';
import { Board } from './fixtures';

const trigTool = (page: Page) => page.locator('#toolbar [data-tool="trigonometricCircle"]');
const settingsDialog = (page: Page) => page.getByRole('dialog', { name: 'Настройки тригонометрической окружности' });
const controlDialog = (page: Page) => page.getByRole('dialog', { name: 'Управление углом' });

async function circles(board: Board): Promise<TrigonometricCircleEl[]> {
  return (await board.elements()).filter((el) => el.type === 'trigonometricCircle') as TrigonometricCircleEl[];
}

async function openBoard(page: Page): Promise<{ board: Board; modelRequests: string[] }> {
  const modelRequests: string[] = [];
  page.on('request', (req) => {
    if (/unimernet|\.onnx(?:$|\?)|\.wasm(?:$|\?)/i.test(req.url())) modelRequests.push(req.url());
  });
  await page.addInitScript(() => {
    localStorage.setItem('abax.tips-disabled', '1');
  });
  const board = new Board(page);
  await board.open('/', 'select');
  await page.locator('#btn-more-tools').click();
  await page.getByRole('button', { name: 'Добавить «Тригонометрическая окружность»' }).click();
  await page.locator('#btn-more-tools').click();
  return { board, modelRequests };
}

test('создание, перетаскивание точки P через +X, управление углом, анимация и настройки без UniMERNet', async ({
  page,
}) => {
  const { board, modelRequests } = await openBoard(page);
  await expect(trigTool(page)).toBeVisible();
  await trigTool(page).click();
  await board.click({ x: 600, y: 420 });

  const [created] = await circles(board);
  expect(created).toBeDefined();
  expect(created.angle).toBeCloseTo(Math.PI / 6, 4);

  // Перетаскиваем точку P (30° -> 350° -> 15°) через положительную полуось X по часовой/против часовой
  const dragPointTo = async (rad: number, steps = 10) => {
    const [cur] = await circles(board);
    const pNow = trigMathToBoard(cur, { x: Math.cos(cur.angle), y: Math.sin(cur.angle) });
    const pTarget = trigMathToBoard(cur, { x: Math.cos(rad), y: Math.sin(rad) });
    const sFrom = await board.screen(pNow);
    const sTo = await board.screen(pTarget);
    await page.mouse.move(sFrom.x, sFrom.y);
    await page.mouse.down();
    await page.mouse.move(sTo.x, sTo.y, { steps });
    await page.mouse.up();
  };

  // Сначала ведём через 330° (по часовой через 0°), чтобы проверить непрерывный отрицательный угол (-30°)
  await dragPointTo(-Math.PI / 6, 12);
  let [afterDrag] = await circles(board);
  expect((afterDrag.angle * 180) / Math.PI).toBeCloseTo(-30, 0);
  // Сам объект ТО не сдвинулся
  expect(afterDrag.x).toBe(created.x);
  expect(afterDrag.y).toBe(created.y);

  // Далее ведём обратно вверх через 0° к 30°
  await dragPointTo(Math.PI / 6, 12);
  [afterDrag] = await circles(board);
  expect((afterDrag.angle * 180) / Math.PI).toBeCloseTo(30, 0);

  // Открываем ПП управления углом
  const angleTrigger = page.locator('.trig-angle-trigger');
  await expect(angleTrigger).toBeVisible();
  await angleTrigger.click();
  const panel = controlDialog(page);
  await expect(panel).toBeVisible();

  // Переключаем единицы на радианы и вводим выражение 3π/4
  await panel.getByRole('radio', { name: 'рад' }).click();
  const exprInput = panel.getByRole('textbox', { name: /Значение угла/ });
  await exprInput.fill('3π/4');
  await exprInput.press('Enter');
  await expect.poll(async () => (await circles(board))[0].angle).toBeCloseTo((3 * Math.PI) / 4, 5);

  // Переключаем функции и проверяем живые значения + 'Не определён' для tg(90°)
  await panel.getByRole('switch', { name: 'sin α', exact: true }).click();
  await panel.getByRole('switch', { name: 'cos α', exact: true }).click();
  await panel.getByRole('switch', { name: 'tg α', exact: true }).click();
  await panel.getByRole('button', { name: 'π/2', exact: true }).click();
  await expect(panel.locator('.trig-func-row').nth(2)).toContainText('Не определён');

  // Запускаем анимацию, ждём смещения и останавливаем — одна запись в истории Undo
  const countBeforeAnim = (await circles(board))[0].angle;
  await panel.getByRole('button', { name: 'Запустить' }).click();
  await expect(panel.getByRole('button', { name: 'Приостановить анимацию', exact: true })).toBeVisible();
  await page.waitForTimeout(450);
  await panel.getByRole('button', { name: 'Остановить анимацию', exact: true }).click();
  const angleAfterStop = (await circles(board))[0].angle;
  expect(angleAfterStop).not.toBeCloseTo(countBeforeAnim, 2);

  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  // Открываем ПП настроек и проверяем вкладки, значимые углы и тултип при наведении
  await page.locator('.plane-trigger').click();
  const settings = settingsDialog(page);
  await expect(settings).toBeVisible();
  await settings.getByRole('switch', { name: 'Значимые углы' }).click();
  await settings.getByRole('switch', { name: 'Прямоугольный треугольник' }).click();
  await settings.getByRole('tab', { name: 'Угол' }).click();
  await settings.getByRole('radio', { name: 'Десятичные' }).click();
  await settings.getByRole('tab', { name: 'Оформление' }).click();
  await expect(settings.getByText('Синус (sin α)')).toBeVisible();
  await page.keyboard.press('Escape');

  // Наведение на точку 45° на окружности показывает тултип с десятичными значениями
  const [cur] = await circles(board);
  const sig45 = trigMathToBoard(cur, { x: Math.SQRT1_2, y: Math.SQRT1_2 });
  await board.move(sig45);
  const tooltip = page.locator('.trig-angle-tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText('45°');
  await expect(tooltip).toContainText('sin');

  // Регрессия: клик по значимой точке, затем удаление ТО — подсказка должна исчезнуть
  await board.click(sig45);
  await expect.poll(async () => (await circles(board))[0].angle).toBeCloseTo(Math.PI / 4, 3);
  await board.move(sig45);
  await expect(tooltip).toBeVisible();
  if (!(await board.state()).selection.includes(cur.id)) {
    await board.click({ x: cur.x + 25, y: cur.y + 25 });
  }
  await expect.poll(async () => (await board.state()).selection).toContain(cur.id);
  await board.move(sig45);
  await expect(tooltip).toBeVisible();
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await circles(board)).length).toBe(0);
  await expect(tooltip).toBeHidden();

  expect(modelRequests).toEqual([]);
});

test('блокировка, дочерние штрихи/маркер, палитра, дублирование, экспорт/импорт и скрытие инструмента', async ({
  page,
}) => {
  const { board, modelRequests } = await openBoard(page);
  await trigTool(page).click();
  await board.click({ x: 600, y: 420 });
  const [circle] = await circles(board);

  // Рамка в палитре: задаём цвет и убеждаемся, что рамка применилась
  await board.quickMenu.locator('[data-ctx="style"]').click();
  const stylePanel = page.locator('.ctx-panel[data-kind="style"]');
  await stylePanel.locator('.ctx-swatches:not(.custom) [data-c="#ff6464"]').click();
  await expect.poll(async () => (await circles(board))[0].color).toBe('#ff6464');
  await page.keyboard.press('Escape');

  // Блокируем ТО: перемещение заблокировано, но владелец может крутить точку P и открывать ПП
  await page.locator('.plane-lock').click();
  await expect.poll(async () => (await circles(board))[0].locked).toBe(true);
  await page.mouse.move(1000, 700);
  await expect(page.locator('.plane-lock')).toHaveCSS('opacity', '1');

  // Перетаскиваем точку P на заблокированной ТО -> угол меняется, x/y не меняются
  const p0 = trigMathToBoard(circle, { x: Math.cos(circle.angle), y: Math.sin(circle.angle) });
  const pTarget = trigMathToBoard(circle, { x: Math.cos(Math.PI / 2), y: Math.sin(Math.PI / 2) });
  await board.drag([p0, pTarget]);
  const [afterLockedDrag] = await circles(board);
  expect(afterLockedDrag.x).toBe(circle.x);
  expect(afterLockedDrag.y).toBe(circle.y);
  expect((afterLockedDrag.angle * 180) / Math.PI).toBeCloseTo(90, 0);

  // Рисуем пером и маркером внутри ТО -> сохраняется planeId
  await board.tool('p');
  await board.drag([
    { x: circle.x + 80, y: circle.y + 80 },
    { x: circle.x + 160, y: circle.y + 120 },
  ]);
  await board.tool('m');
  await board.drag([
    { x: circle.x + 180, y: circle.y + 90 },
    { x: circle.x + 250, y: circle.y + 90 },
  ]);
  const withChildren = await board.elements();
  expect(withChildren.filter((el) => el.planeId === circle.id)).toHaveLength(2);

  // Разблокируем и проверим дублирование + экспорт JSON + импорт + выключение инструмента
  await board.tool('v');
  await board.click({ x: circle.x + 30, y: circle.y + 30 });
  await page.locator('.plane-lock').click();
  await expect.poll(async () => (await circles(board))[0].locked).toBeUndefined();
  if (!(await board.state()).selection.includes(circle.id)) {
    await board.click({ x: circle.x + 30, y: circle.y + 30 });
  }
  await page.keyboard.press('Control+d');
  await expect.poll(async () => (await circles(board)).length).toBe(2);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await circles(board)).length).toBe(1);

  // Экспортируем и импортируем проект JSON
  const projectDownload = page.waitForEvent('download');
  await page.locator('#btn-export').click();
  await page.locator('#export-menu [data-action="project"]').click();
  const json = await projectDownload;
  expect(json.suggestedFilename()).toMatch(/\.json$/);
  const exportPath = test.info().outputPath(json.suggestedFilename());
  await json.saveAs(exportPath);
  const oldId = (await board.state()).project.id;
  await page.locator('#btn-help').click();
  await page.locator('#help-menu').getByRole('button', { name: 'Справка' }).click();
  await page.locator('#side-panel .sp-mode').click();
  await page.locator('.ss-menu [data-value="import"]').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Файл проекта/ }).click();
  await (await chooser).setFiles(exportPath);
  await expect.poll(async () => (await board.state()).project.id).not.toBe(oldId);
  expect((await circles(board)).length).toBe(1);
  if (await page.locator('#side-panel').isVisible()) await page.locator('#side-panel-close').click();

  // Прячем инструмент через панель «Инструменты» — объект ТО на холсте остаётся
  await page.locator('#btn-more-tools').click();
  await page.getByRole('button', { name: 'Убрать «Тригонометрическая окружность»' }).click();
  await page.locator('#btn-more-tools').click();
  await expect(trigTool(page)).toHaveCount(0);
  expect((await circles(board)).length).toBe(1);

  expect(modelRequests).toEqual([]);
});
