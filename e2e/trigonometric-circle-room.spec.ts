import { trigMathToBoard } from '../src/trigonometric-circle-math';
import type { TrigonometricCircleEl } from '../src/types';
import { expect, test } from './host';

test('ТО в совместной работе: только автор управляет ТО и анимацией, гость рисует внутри ТО', async ({
  host,
  join,
}) => {
  await host.page.locator('#btn-more-tools').click();
  await host.page.getByRole('button', { name: 'Добавить «Тригонометрическая окружность»' }).click();
  await host.page.locator('#btn-more-tools').click();
  await host.page.locator('#toolbar [data-tool="trigonometricCircle"]').click();
  await host.board.click({ x: 600, y: 420 });

  const guest = await join(await host.share(), 'Ученик ТО');
  await expect.poll(() => guest.board.count('trigonometricCircle')).toBe(1);
  await host.setRight('Ученик ТО', 0, 'edit');
  await expect(guest.page.locator('body')).not.toHaveClass(/readonly-mode/);

  // Даже с правом edit у гостя нет кнопок управления ТО
  await guest.board.click({ x: 600, y: 420 });
  await expect(guest.page.locator('.trig-angle-trigger')).toHaveCount(0);
  await expect(guest.page.locator('.plane-lock')).toHaveCount(0);
  await expect(guest.page.locator('.plane-trigger')).toHaveCount(0);

  // Гость не может переместить ТО, но может рисовать пером внутри неё (с привязкой planeId)
  await guest.board.tool('p');
  await guest.board.drag([
    { x: 520, y: 380 },
    { x: 640, y: 450 },
  ]);
  await expect.poll(() => host.board.count('stroke')).toBe(1);
  const [hostCircle, hostStroke] = await host.board.elements();
  expect(hostStroke.planeId).toBe(hostCircle.id);

  // Гость не может перетащить точку P
  const circle = hostCircle as TrigonometricCircleEl;
  const pGuest = trigMathToBoard(circle, { x: Math.cos(circle.angle), y: Math.sin(circle.angle) });
  const pTargetGuest = trigMathToBoard(circle, { x: 0, y: 1 });
  await guest.board.tool('v');
  await guest.board.drag([pGuest, pTargetGuest]);
  expect(((await host.board.elements())[0] as TrigonometricCircleEl).angle).toBeCloseTo(circle.angle, 3);

  // Автор включает sin, перетаскивает точку и запускает анимацию -> гость видит живое обновление и финал
  await host.board.tool('v');
  await host.board.click({ x: 460, y: 280 });
  await host.page.locator('.trig-angle-trigger').click();
  const panel = host.page.getByRole('dialog', { name: 'Управление углом' });
  await panel.getByRole('switch', { name: 'sin α' }).click();
  await panel.getByRole('button', { name: '60°', exact: true }).click();
  await expect
    .poll(async () => ((await guest.board.elements())[0] as TrigonometricCircleEl).settings.showSin)
    .toBe(true);
  await expect
    .poll(async () => ((await guest.board.elements())[0] as TrigonometricCircleEl).angle)
    .toBeCloseTo(Math.PI / 3, 3);

  await panel.getByRole('button', { name: 'Запустить' }).click();
  await host.page.waitForTimeout(350);
  await panel.getByRole('button', { name: 'Остановить анимацию', exact: true }).click();
  const hostFinalAngle = ((await host.board.elements())[0] as TrigonometricCircleEl).angle;
  await expect
    .poll(async () => ((await guest.board.elements())[0] as TrigonometricCircleEl).angle)
    .toBeCloseTo(hostFinalAngle, 3);
});
