import { expect, test } from './host';

test('гость видит КП и полученные настройки, а редактирует только при наличии права', async ({ host, join }) => {
  const tool = host.page.locator('#toolbar [data-tool="coordinatePlane"]');
  await host.page.locator('#btn-more-tools').click();
  await host.page.getByRole('switch', { name: 'Координатная плоскость' }).check();
  await host.page.locator('#btn-more-tools').click();
  await tool.click();
  await host.board.click({ x: 620, y: 430 });
  const guest = await join(await host.share(), 'Редактор КП');
  await expect.poll(() => guest.board.count('coordinatePlane')).toBe(1);
  await expect(guest.page.locator('body')).toHaveClass(/readonly-mode/);
  await expect(guest.page.locator('.plane-trigger')).toHaveCount(0);
  await host.setRight('Редактор КП', 0, 'edit');
  await expect(guest.page.locator('body')).not.toHaveClass(/readonly-mode/);
  await guest.page.locator('.plane-trigger').click();
  const menu = guest.page.getByRole('dialog', { name: 'Настройки координатной плоскости' });
  const scale = menu.getByRole('spinbutton', { name: 'Масштаб X' });
  await scale.fill('55');
  await scale.press('Enter');
  await expect.poll(async () => (await host.board.elements())[0]?.settings).toMatchObject({ scaleX: 55, scaleY: 55 });
  await host.setRight('Редактор КП', 0, 'view');
  await expect(menu).toBeHidden();
  await expect(guest.page.locator('.plane-trigger')).toHaveCount(0);
  expect((await guest.board.elements())[0]).toMatchObject({ settings: { scaleX: 55, scaleY: 55 } });
});
