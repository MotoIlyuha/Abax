import { expect, test } from '@playwright/test';
import { Board } from './fixtures';
import { elementHandles } from '../src/geom';
import type { ReactionStampEl } from '../src/types';

test('переносит палитру, ставит штамп по превью и сохраняет его автора и трансформации', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('doska.profile')) return;
    localStorage.setItem('doska.profile', JSON.stringify({
      name: 'Полина', avatar: '🌿', cursorId: 'default', onboarded: true, updatedAt: 1,
    }));
  });
  const board = new Board(page);
  const stamp = async () => (await board.elements()).find(el => el.type === 'reactionStamp') as ReactionStampEl;
  await board.open('/', 'select');
  await page.locator('.tool[data-tool="reactionStamp"]').click();

  const palette = page.getByRole('group', { name: 'Реакции', exact: true });
  await expect(palette.locator('.reaction-palette-items > button')).toHaveCount(8);
  const handle = palette.locator('.panel-grip');
  await expect(handle).toHaveClass(/shows-title/);
  await handle.click();
  const grip = await handle.boundingBox();
  const original = await palette.boundingBox();
  expect(grip).not.toBeNull();
  expect(original).not.toBeNull();
  await page.mouse.move(grip!.x + grip!.width / 2, grip!.y + grip!.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip!.x + grip!.width / 2 + 120, grip!.y + grip!.height / 2 - 60, { steps: 4 });
  await page.mouse.up();
  expect((await palette.boundingBox())!.x).toBeCloseTo(original!.x + 120, 0);

  const canvas = (await board.canvas.boundingBox())!;
  const point = { x: canvas.x + 660, y: canvas.y + 320 };
  await palette.getByRole('button', { name: 'Вопрос' }).click();
  await page.mouse.move(point.x, point.y);
  const preview = page.locator('.reaction-preview');
  await expect(preview).toBeVisible();
  await expect(board.canvas).toHaveCSS('cursor', /^url\(/);
  const ghost = (await preview.boundingBox())!;
  expect(ghost.x + ghost.width / 2).toBeCloseTo(point.x, 0);
  expect(ghost.y + ghost.height / 2).toBeCloseTo(point.y, 0);
  const angle = await preview.evaluate(el => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    return Math.atan2(matrix.b, matrix.a);
  });
  await page.mouse.click(point.x, point.y);
  await expect(preview).toBeHidden();
  const placed = await stamp();
  expect(placed).toMatchObject({ stamp: 'question', authorName: 'Полина', authorAvatar: '🌿' });
  expect(placed.rot).toBeCloseTo(angle, 5);
  expect(Math.abs(placed.rot!)).toBeLessThanOrEqual(Math.PI / 15);
  const center = { x: placed.x + placed.w / 2, y: placed.y + placed.h / 2 };
  const centerOnScreen = await board.screen(center);
  expect(centerOnScreen.x).toBeCloseTo(point.x, 0);
  expect(centerOnScreen.y).toBeCloseTo(point.y, 0);

  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await board.move(center);
  const author = page.getByRole('tooltip').filter({ hasText: 'Полина' });
  await expect(author).toBeVisible();
  await expect(author.locator('.ua-circle')).toHaveText('🌿');
  await board.click(center, { button: 'right' });
  await expect(board.quickMenu).toBeHidden();
  await board.click(center);
  expect((await board.state()).selection).toEqual([placed.id]);
  await expect(board.quickMenu).toBeHidden();
  await expect(page.locator('#annot-layer .an-row.selected')).toHaveCount(0);

  const { zoom } = (await board.state()).camera;
  const resize = elementHandles(placed, zoom).find(({ h }) => h.kind === 'resize' && h.dx === 1 && h.dy === 1)!;
  await board.drag([resize, { x: resize.x + 40 / zoom, y: resize.y + 20 / zoom }]);
  const resized = await stamp();
  expect(resized.w).toBeGreaterThan(placed.w);
  expect(resized.h).toBeGreaterThan(placed.h);
  const rotate = elementHandles(resized, zoom).find(({ h }) => h.kind === 'rotate')!;
  await board.drag([rotate, { x: rotate.x + 55 / zoom, y: rotate.y - 20 / zoom }]);
  const rotated = await stamp();
  expect(rotated.rot).not.toBeCloseTo(placed.rot!, 2);

  await page.keyboard.press('Control+z');
  expect(await stamp()).toEqual(resized);
  await page.keyboard.press('Control+Shift+z');
  expect(await stamp()).toEqual(rotated);
  await board.saved();
  await page.reload();
  await board.ready();
  expect(await stamp()).toEqual(rotated);
});
