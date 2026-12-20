import { graphParameterKey } from '../src/coordinate-plane-parameters';
import { mathToBoard } from '../src/coordinate-plane';
import type { CoordinatePlaneEl } from '../src/types';
import { expect, test } from './host';

test('гость видит КП и полученные настройки, а редактирует только при наличии права', async ({ host, join }) => {
  const tool = host.page.locator('#toolbar [data-tool="coordinatePlane"]');
  await host.page.locator('#btn-more-tools').click();
  await host.page.getByRole('button', { name: 'Добавить «Координатная плоскость»' }).click();
  await host.page.locator('#btn-more-tools').click();
  await tool.click();
  await host.board.click({ x: 620, y: 430 });
  await host.board.tool('p');
  await host.board.drag([
    { x: 515, y: 385 },
    { x: 550, y: 401 },
  ]);
  const guest = await join(await host.share(), 'Редактор КП');
  await expect.poll(() => guest.board.count('coordinatePlane')).toBe(1);
  await expect.poll(() => guest.board.count('stroke')).toBe(1);
  await expect(guest.page.locator('body')).toHaveClass(/readonly-mode/);
  await expect(guest.page.locator('.plane-trigger')).toHaveCount(0);
  await host.setRight('Редактор КП', 0, 'edit');
  await expect(guest.page.locator('body')).not.toHaveClass(/readonly-mode/);
  await guest.board.click({ x: 620, y: 430 });
  await guest.page.locator('.plane-trigger').click();
  const menu = guest.page.getByRole('dialog', { name: 'Настройки координатной плоскости' });
  const scale = menu.getByRole('spinbutton', { name: 'Масштаб X' });
  await scale.fill('55');
  await scale.press('Enter');
  await expect.poll(async () => (await host.board.elements())[0]?.settings).toMatchObject({ scaleX: 55, scaleY: 55 });
  expect((await guest.board.elements())[1]).toEqual((await host.board.elements())[1]);
  await guest.page.keyboard.press('Escape');
  await guest.board.move({ x: 585, y: 440 });
  await guest.page.getByRole('button', { name: 'Заблокировать', exact: true }).click();
  await expect.poll(async () => (await host.board.elements())[0].locked).toBe(true);
  await guest.board.tool('p');
  await guest.board.drag([
    { x: 590, y: 440 },
    { x: 640, y: 465 },
  ]);
  await expect.poll(() => host.board.count('stroke')).toBe(2);
  const [plane, , guestStroke] = await host.board.elements();
  expect(guestStroke.planeId).toBe(plane.id);
  await host.setRight('Редактор КП', 0, 'view');
  await expect(menu).toBeHidden();
  await expect(guest.page.locator('.plane-trigger')).toHaveCount(0);
  expect((await guest.board.elements())[0]).toMatchObject({ settings: { scaleX: 55, scaleY: 55 } });
});

test('автор меняет график и точки заблокированной КП, редактор видит их и рисует внутри КП', async ({ host, join }) => {
  await host.page.locator('#btn-more-tools').click();
  await host.page.getByRole('button', { name: 'Добавить «Координатная плоскость»' }).click();
  await host.page.locator('#btn-more-tools').click();
  await host.page.locator('#toolbar [data-tool="coordinatePlane"]').click();
  await host.board.click({ x: 620, y: 430 });
  await host.page.getByRole('button', { name: 'Заблокировать', exact: true }).click();
  const guest = await join(await host.share(), 'Редактор графиков');
  await host.setRight('Редактор графиков', 0, 'edit');
  await expect(guest.page.locator('body')).not.toHaveClass(/readonly-mode/);
  await host.board.move({ x: 615, y: 420 });
  await host.page.locator('.plane-graph-trigger').click();
  const panel = host.page.getByRole('dialog', { name: 'Графики' });
  await panel.locator('math-field').evaluate((el) => {
    (el as HTMLElement & { value: string }).value = 'y=x^2-a+1';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await panel.getByRole('button', { name: 'Сохранить' }).click();
  await panel.getByRole('button', { name: 'Параметры', exact: true }).click();
  const options = host.page.getByRole('dialog', { name: 'Параметры графика' });
  await options.getByRole('switch', { name: 'Нули функции', exact: true }).check();
  await options.getByRole('switch', { name: 'Экстремумы', exact: true }).check();
  await panel.getByRole('switch', { name: 'Показывать координаты точек' }).check();
  const key = graphParameterKey((await host.board.elements())[0].graphs[0].id, 'a');
  await expect
    .poll(async () => (await guest.board.elements())[0])
    .toMatchObject({
      locked: true,
      graphs: [{ latex: 'y=x^2-a+1', visible: true }],
      parameters: { [key]: { value: 1 } },
      significantPoints: { coordinates: true },
    });
  await guest.board.tool('v');
  const rendered = (await guest.board.elements())[0] as CoordinatePlaneEl;
  await guest.board.move(mathToBoard(rendered, { x: 0, y: 0 }));
  await expect(guest.page.locator('.plane-point-tooltip')).toContainText('Локальный минимум');
  await expect(guest.page.locator('.plane-point-tooltip')).toContainText('Нуль функции');
  await expect(guest.page.locator('.plane-graph-trigger')).toHaveCount(0);
  const screen = await guest.board.screen(mathToBoard(rendered, { x: -1.4, y: 0 }));
  const curveY = () =>
    guest.board.canvas.evaluate((canvas, { x, y }) => {
      const cv = canvas as HTMLCanvasElement;
      const rect = cv.getBoundingClientRect();
      const dpr = cv.width / rect.width;
      const width = Math.round(7 * dpr);
      const source = cv
        .getContext('2d')!
        .getImageData(
          Math.round((x - rect.left - 3.5) * dpr),
          Math.round((y - rect.top - 95) * dpr),
          width,
          Math.round(190 * dpr),
        ).data;
      for (let index = 0; index < source.length; index += 4) {
        if (source[index] + 35 < source[index + 2] && source[index + 1] + 30 < source[index + 2]) {
          return Math.floor(index / 4 / width);
        }
      }
      return -1;
    }, screen);
  const initialY = await curveY();
  expect(initialY).toBeGreaterThan(0);
  await panel.getByRole('button', { name: 'Запустить анимацию a' }).click();
  await expect.poll(async () => (await curveY()) - initialY).toBeGreaterThan(4);
  expect((await guest.board.elements())[0].parameters[key].value).toBe(1);
  await panel.getByRole('button', { name: 'Приостановить анимацию a' }).click();
  await panel.getByRole('slider', { name: 'Ползунок a' }).press('End');
  await expect.poll(async () => (await host.board.elements())[0].parameters[key].value).toBe(5);
  await expect.poll(async () => (await guest.board.elements())[0].parameters[key].value).toBe(5);
  await guest.board.tool('p');
  await guest.board.drag([
    { x: 570, y: 420 },
    { x: 602, y: 456 },
  ]);
  await expect.poll(() => host.board.count('stroke')).toBe(1);
  expect((await host.board.elements())[1]?.planeId).toBe((await host.board.elements())[0]?.id);
});

test('редактор видит график из формулы автора, а вставка КП оставляет графики у оригинала', async ({ host, join }) => {
  const guest = await join(await host.share(), 'Редактор формул');
  await host.setRight('Редактор формул', 0, 'edit');
  await expect(guest.page.locator('body')).not.toHaveClass(/readonly-mode/);
  const tool = host.page.locator('#toolbar [data-tool="handwrittenMath"]');
  if (!(await tool.isVisible())) {
    await host.page.locator('#btn-more-tools').click();
    await host.page.getByRole('button', { name: 'Добавить «Формулы»' }).click();
    await host.page.locator('#btn-more-tools').click();
  }
  await tool.click();
  await host.page.getByRole('button', { name: /Клавиатурный ввод/ }).click();
  await host.board.click({ x: 310, y: 380 });
  const editor = host.page.getByRole('region', { name: 'Редактор формулы' });
  await editor.locator('math-field').press('x');
  await editor.getByRole('button', { name: 'Вставить' }).click();
  await host.board.quickMenu.getByRole('button', { name: 'Действия с графиком' }).click();
  await host.board.quickMenu.getByRole('button', { name: 'Построить график' }).click();
  await expect.poll(() => guest.board.count()).toBe(2);
  const [formula, plane] = await guest.board.elements();
  expect(plane.graphs).toMatchObject([{ latex: 'x' }]);
  const from = { x: formula.x + formula.w / 2, y: formula.y + formula.h / 2 };
  const to = { x: plane.x + plane.w / 2, y: plane.y + plane.h / 2 };
  await host.board.move(from);
  await host.page.mouse.down();
  await host.board.move(to, 10);
  await expect(host.page.locator('.formula-drop-hint')).toHaveText('Построить график');
  expect(await guest.board.elements()).toEqual([formula, plane]);
  await host.page.mouse.up();
  await expect.poll(async () => (await guest.board.elements())[1].graphs).toHaveLength(2);
  const updatedPlane = (await guest.board.elements())[1];

  await guest.board.tool('v');
  await guest.board.click(from);
  await expect.poll(async () => (await guest.board.state()).selection).toEqual([formula.id]);
  await expect(guest.board.quickMenu.getByRole('button', { name: 'Действия с графиком' })).toHaveCount(0);
  await guest.board.move(from);
  await guest.page.mouse.down();
  await guest.board.move(to, 10);
  await expect(guest.page.locator('.formula-drop-hint')).toHaveText('Только автор доски может добавлять графики');
  await guest.page.mouse.up();
  await expect(guest.page.locator('.formula-drop-hint')).toBeHidden();
  expect(await guest.board.elements()).toEqual([formula, updatedPlane]);
  await guest.page.evaluate((source) => {
    const data = new DataTransfer();
    data.setData('application/x-doska-elements', JSON.stringify({ elements: [source] }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, updatedPlane);
  await expect.poll(() => host.board.count('coordinatePlane')).toBe(2);
  const copies = (await host.board.elements()).filter((el) => el.type === 'coordinatePlane');
  expect(copies[0].graphs).toEqual(updatedPlane.graphs);
  expect(copies[1]).not.toHaveProperty('graphs');
});
