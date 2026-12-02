import { expect, test } from '@playwright/test';
import { Board } from './fixtures';

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme === 'light' ? 'Светлая схема' : 'Тёмная схема', () => {
    test.use({ colorScheme, hasTouch: true, isMobile: true, viewport: { width: 390, height: 680 } });

    test('выбор математики касанием восстанавливается после перезагрузки', async ({ page }) => {
      const downloads: string[] = [];
      page.on('request', (request) => {
        if (/unimernet|\.onnx(?:$|\?)/i.test(request.url())) downloads.push(request.url());
      });

      await page.goto('/');
      await page.locator('.ob-skip').tap();
      await page.locator('.ob-name').fill('Лена');
      await page.locator('.ob-continue').tap();
      const math = page.getByRole('switch', { name: 'Математика' });
      await math.tap();
      await expect(math).toBeChecked();
      await expect(page.locator('.ob-progress')).toHaveText('Шаг 3 из 4');
      expect(await page.locator('.ob-window').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

      await page.reload();
      await expect(math).toBeChecked();
      await page.locator('.ob-step3 .ob-back').tap();
      await expect(page.locator('.ob-name')).toHaveValue('Лена');
      await page.locator('.ob-continue').tap();
      await expect(math).toBeChecked();
      await page.locator('.ob-subject-continue').tap();
      await page.locator('.ob-step4 .pd-name').fill('Геометрия');
      await page.reload();
      await expect(page.locator('.ob-step4 .pd-name')).toHaveValue('Геометрия');
      await page.locator('.ob-create').tap();

      await expect(page.locator('#onboarding')).toHaveCount(0);
      const solids = page.locator('#btn-professional-solids');
      const formula = page.locator('#toolbar [data-tool="handwrittenMath"]');
      const plane = page.locator('#toolbar [data-tool="coordinatePlane"]');
      await expect(solids).toBeVisible();
      await expect(formula).toHaveCount(1);
      await expect(plane).toHaveCount(1);
      const sameIsland = await solids.evaluate(
        (el) =>
          el
            .closest('.toolbar-island')
            ?.querySelectorAll('[data-tool="handwrittenMath"], [data-tool="coordinatePlane"]').length === 2,
      );
      expect(sameIsland).toBe(true);
      await page.reload();
      await new Board(page).ready();
      await expect(solids).toBeVisible();
      await expect(formula).toHaveCount(1);
      await expect(plane).toHaveCount(1);
      expect(downloads).toEqual([]);
    });
  });
}

test('основные инструменты при пропуске и изменение состава после онбординга', async ({ page }) => {
  await page.goto('/');
  await page.locator('.ob-skip').click();
  await page.locator('.ob-continue').click();
  await page.locator('.ob-subject-skip').click();
  await page.locator('.ob-create').click();
  const formula = page.locator('#toolbar [data-tool="handwrittenMath"]');
  const solids = page.locator('#btn-professional-solids');
  const plane = page.locator('#toolbar [data-tool="coordinatePlane"]');
  await expect(formula).toHaveCount(0);
  await expect(plane).toHaveCount(0);
  await expect(page.locator('#btn-solids')).toHaveCount(0);
  await page.locator('#btn-more-tools').click();
  await page.getByRole('switch', { name: 'Математика' }).check();
  await expect(solids).toBeVisible();
  await expect(formula).toHaveCount(1);
  await expect(plane).toHaveCount(1);
  await page.locator('#btn-more-tools').click();
  await formula.click();
  const picker = page.locator('#formula-picker');
  await expect(picker.getByRole('button', { name: /Клавиатурный ввод/ })).toBeVisible();
  await expect(picker.getByRole('button', { name: /Рукописный ввод/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await solids.click();
  const board = new Board(page);
  await board.drag([
    { x: 550, y: 375 },
    { x: 680, y: 480 },
  ]);
  expect(await board.count('solid')).toBe(1);
  await page.locator('#btn-more-tools').click();
  await page.getByRole('switch', { name: 'Стереометрия' }).uncheck();
  await page.getByRole('switch', { name: 'Формулы' }).uncheck();
  await expect(solids).toHaveCount(0);
  await expect(formula).toHaveCount(0);
  expect(await board.count('solid')).toBe(1);
});
