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
      await expect(page.locator('.ob-window')).toHaveCSS('color-scheme', 'light only');
      await expect(page.locator('.ob-window')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      const math = page.getByRole('checkbox', { name: 'Математика' });
      const tools = page.locator('.ob-subject-tool');
      await expect(tools).toHaveText([
        'Стереометрия',
        'Формулы',
        'Координатная плоскость',
        'Тригонометрическая окружность',
      ]);
      await expect(tools.filter({ hasText: 'Координатная плоскость' }).locator('svg')).toHaveCount(1);
      await expect(tools.filter({ hasText: 'Тригонометрическая окружность' }).locator('svg')).toHaveCount(1);
      const continueButton = page.locator('.ob-subject-continue');
      await expect(continueButton).toHaveAccessibleName('Продолжить без дополнительных инструментов');
      const buttonSize = () =>
        continueButton.evaluate((el) => {
          const button = el as HTMLButtonElement;
          return [button.offsetWidth, button.offsetHeight];
        });
      const before = await buttonSize();
      await page.locator('.ob-subject-preview').tap();
      await expect(math).toBeChecked();
      await expect(continueButton).toHaveAccessibleName('Продолжить');
      expect(await buttonSize()).toEqual(before);
      expect(await page.locator('.ob-window').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

      await page.reload();
      await expect(math).toBeChecked();
      await page.locator('.ob-step3 .ob-back').tap();
      await expect(page.locator('.ob-name')).toHaveValue('Лена');
      await page.locator('.ob-continue').tap();
      await expect(math).toBeChecked();
      await continueButton.tap();
      await page.locator('.ob-step4 .pd-name').fill('Геометрия');
      await page.reload();
      await expect(page.locator('.ob-step4 .pd-name')).toHaveValue('Геометрия');
      await page.locator('.ob-create').tap();

      await expect(page.locator('#onboarding')).toHaveCount(0);
      const solids = page.locator('#btn-professional-solids');
      const formula = page.locator('#toolbar [data-tool="handwrittenMath"]');
      const plane = page.locator('#toolbar [data-tool="coordinatePlane"]');
      const trig = page.locator('#toolbar [data-tool="trigonometricCircle"]');
      await expect(solids).toBeVisible();
      await expect(formula).toHaveCount(1);
      await expect(plane).toHaveCount(1);
      await expect(trig).toHaveCount(1);
      const sameIsland = await solids.evaluate(
        (el) =>
          el
            .closest('.toolbar-island')
            ?.querySelectorAll(
              '[data-tool="handwrittenMath"], [data-tool="coordinatePlane"], [data-tool="trigonometricCircle"]',
            ).length === 3,
      );
      expect(sameIsland).toBe(true);
      await page.reload();
      await new Board(page).ready();
      await expect(solids).toBeVisible();
      await expect(formula).toHaveCount(1);
      await expect(plane).toHaveCount(1);
      await expect(trig).toHaveCount(1);
      expect(downloads).toEqual([]);
    });
  });
}

test('основные инструменты при пропуске и изменение состава после онбординга', async ({ page }) => {
  const downloads: string[] = [];
  page.on('request', (request) => {
    if (/unimernet|\.onnx(?:$|\?)/i.test(request.url())) downloads.push(request.url());
  });
  await page.goto('/');
  await page.locator('.ob-skip').click();
  await page.locator('.ob-continue').click();
  await expect(page.getByRole('heading', { name: 'Настройте Abax под себя' })).toBeVisible();
  const math = page.getByRole('checkbox', { name: 'Математика' });
  await page.keyboard.press('Tab');
  await expect(math).toBeFocused();
  await page.keyboard.press('Space');
  await expect(math).toBeChecked();
  await page.keyboard.press('Space');
  await expect(math).not.toBeChecked();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Продолжить без дополнительных инструментов' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.locator('.ob-create').click();
  const formula = page.locator('#toolbar [data-tool="handwrittenMath"]');
  const solids = page.locator('#btn-professional-solids');
  const plane = page.locator('#toolbar [data-tool="coordinatePlane"]');
  const trig = page.locator('#toolbar [data-tool="trigonometricCircle"]');
  await expect(formula).toHaveCount(0);
  await expect(plane).toHaveCount(0);
  await expect(trig).toHaveCount(0);
  await expect(page.locator('#btn-solids')).toHaveCount(0);
  const more = page.locator('#btn-more-tools');
  const panel = page.getByRole('complementary', { name: 'Инструменты' });
  const category = panel.locator('summary');
  const count = panel.getByRole('status');
  const addAll = panel.getByRole('button', { name: 'Добавить все инструменты' });
  const removeAll = panel.getByRole('button', { name: 'Убрать все инструменты' });
  await more.click();
  await expect(count).toHaveText('Добавлено: 0');
  await expect(removeAll).toBeDisabled();
  await addAll.click();
  await expect(count).toHaveText('Добавлено: 4');
  await expect(addAll).toBeDisabled();
  await expect(solids).toBeVisible();
  await expect(formula).toHaveCount(1);
  await expect(plane).toHaveCount(1);
  await expect(trig).toHaveCount(1);
  await category.press('Space');
  await expect(removeAll).toBeHidden();
  await expect(category).toContainText('4 из 4');
  await category.press('Enter');
  await expect(removeAll).toBeVisible();
  const close = panel.getByRole('button', { name: 'Закрыть', exact: true });
  await close.hover();
  await expect(page.locator('#tooltip')).toHaveText('Закрыть');
  await close.click();
  await expect(panel).toBeHidden();
  await expect(more).toBeFocused();
  expect(downloads).toEqual([]);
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
  await more.click();
  await panel.getByRole('button', { name: 'Убрать «Стереометрия»' }).click();
  await panel.getByRole('button', { name: 'Убрать «Формулы»' }).click();
  await expect(solids).toHaveCount(0);
  await expect(formula).toHaveCount(0);
  await expect(count).toHaveText('Добавлено: 2');
  await addAll.click();
  await expect(count).toHaveText('Добавлено: 4');
  await removeAll.click();
  await expect(count).toHaveText('Добавлено: 0');
  await expect(plane).toHaveCount(0);
  await expect(trig).toHaveCount(0);
  expect(await board.count('solid')).toBe(1);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(more).toBeFocused();
  await page.reload();
  await more.click();
  await expect(count).toHaveText('Добавлено: 0');
});
