import { expect, test } from './fixtures';
import type { Locator, Page } from '@playwright/test';

async function dragGrip(page: Page, grip: Locator, x: number, y: number): Promise<void> {
  if (await grip.evaluate((el) => el.classList.contains('shows-title'))) await grip.click();
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 7 });
  await page.mouse.up();
}

test('стандартные островки и пресеты внутри группы', async ({ board, page }) => {
  const toolbar = page.locator('#toolbar');
  await expect(toolbar.locator('.toolbar-island:visible')).toHaveCount(3);
  await expect(toolbar.locator('.style-btn')).toHaveCount(0);
  await expect(toolbar.locator('.toolbar-island').nth(1).locator('.tool')).toHaveCount(2);
  await page.locator('#btn-draw').click();
  const group = page.locator('.ctx-panel[data-kind="shapes"]');
  await expect(group.locator('.style-btn')).toHaveCount(3);
  await expect(group.locator('.ctx-shapes')).toHaveCSS('grid-template-columns', '34px');
  await group.locator('[data-shape="highlighter"]').click();
  await group.locator('[data-preset="1"]').click();
  await group.locator('[data-preset="1"]').click();
  const style = page.locator('.ctx-panel[data-kind="style"]');
  await expect(style).toBeVisible();
  expect((await style.boundingBox())!.x).toBeGreaterThan((await group.boundingBox())!.x);
  await group.locator('[data-preset="2"]').click();
  await expect(style).toBeVisible();
  await expect(group.locator('[data-preset="2"]')).toHaveClass(/current/);
  await board.drag([
    { x: 550, y: 440 },
    { x: 700, y: 470 },
  ]);
  await expect(style).toHaveCount(0);
  await expect(group).toBeVisible();
  expect(await board.count('stroke')).toBe(1);
});

test('возврат откреплённой палитры при закрытой группе', async ({ page }) => {
  await page.locator('#btn-draw').click();
  const group = page.locator('.ctx-panel[data-kind="shapes"]');
  const current = group.locator('.style-btn.current');
  await current.click();
  const style = page.locator('.ctx-panel[data-kind="style"]');
  await dragGrip(page, style.locator('.panel-grip'), 650, 200);
  await expect(style).toHaveClass(/detached/);
  await page.locator('#btn-draw').click();
  await expect(group).toHaveCount(0);
  await expect(style).toBeVisible();
  await style.locator('.panel-grip').press('Enter');
  await expect(style).toHaveCount(0);
  await page.locator('#btn-draw').click();
  await current.click();
  await expect(style).toBeVisible();
  await expect(style).not.toHaveClass(/detached/);
});

test('удержание работает в ПИ и ГИ, двойной клик серию не включает', async ({ board, page }) => {
  const button = page.locator('#btn-shapes');
  await button.dblclick();
  await expect(button).not.toHaveClass(/sticky/);
  await button.click({ delay: 650 });
  await expect(button).toHaveClass(/sticky/);
  await board.drag([
    { x: 500, y: 350 },
    { x: 590, y: 410 },
  ]);
  await board.drag([
    { x: 650, y: 350 },
    { x: 740, y: 410 },
  ]);
  expect(await board.count('shape')).toBe(2);
  const ellipse = page.locator('.ctx-panel [data-shape="ellipse"]');
  await ellipse.click({ delay: 650 });
  await expect(ellipse).toHaveClass(/sticky/);
  await board.drag([
    { x: 800, y: 350 },
    { x: 890, y: 410 },
  ]);
  expect((await board.elements()).at(-1)?.shape).toBe('ellipse');
  expect((await board.state()).tool).toBe('ellipse');
});

test('редактор сохраняет ширину группы, пресеты и границы', async ({ page }) => {
  await page.keyboard.press('Control+Comma');
  await page.locator('.sd-nav-item[data-section="toolbar"]').click();
  const group = page.locator('.tbe [data-group="draw"]');
  await group.getByRole('button', { name: 'Настроить' }).click();
  const groupPreview = page.getByRole('region', { name: 'Предпросмотр группы «Рисование»' });
  await expect(groupPreview).toBeVisible();
  const columns = page.getByRole('spinbutton', { name: 'Ширина в ячейках' });
  await columns.press('ArrowUp');
  await expect(groupPreview.locator('.tbe-pv-group')).toHaveCSS('grid-template-columns', '30px 30px');
  const presets = page.getByRole('spinbutton', { name: 'Пресеты цвета' });
  await presets.press('ArrowDown');
  await expect(groupPreview.locator('.style-ind')).toHaveCount(2);
  const previewTrigger = page.getByRole('button', { name: 'Рисование', exact: true });
  await previewTrigger.click();
  await expect(groupPreview).toHaveCount(0);
  await previewTrigger.click();
  await expect(groupPreview).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(groupPreview).toHaveCount(0);
  await previewTrigger.click();
  await expect(groupPreview).toBeVisible();
  await previewTrigger.click();
  await page.locator('.tbe-col-head .tbe-configure').click();
  const toolbarMenu = page.getByRole('group', { name: 'Настройки панели инструментов' });
  await expect(toolbarMenu.getByRole('button', { name: 'Сбросить' })).toBeVisible();
  const toggle = toolbarMenu.getByRole('switch', { name: 'Разрешить перетаскивать' });
  const before = await toggle.isChecked();
  await expect(toolbarMenu.locator('.switch-track')).toHaveCSS('height', '20px');
  await toggle.press('Space');
  if (before) await expect(toggle).not.toBeChecked();
  else await expect(toggle).toBeChecked();
  await toolbarMenu.getByRole('spinbutton', { name: 'Пресеты цвета' }).press('End');
  await expect(page.locator('.tbe-preview-islands > .toolbar-island').first().locator('.style-ind')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Добавить границу островка' }).click();
  await page.reload();
  await page.locator('#btn-draw').click();
  await expect(page.locator('.ctx-shapes')).toHaveCSS('grid-template-columns', '34px 34px');
  await expect(page.locator('.ctx-shapes .style-btn')).toHaveCount(2);
  await expect(page.locator('#toolbar .toolbar-island').first().locator('.style-btn')).toHaveCount(3);
  await expect(page.locator('#toolbar .toolbar-island:visible')).toHaveCount(4);
});

test('пресеты участвуют в ширине и помещаются рядом с инструментами', async ({ page }) => {
  await page.keyboard.press('Control+Comma');
  await page.locator('.sd-nav-item[data-section="toolbar"]').click();
  await page.locator('.tbe [data-group="draw"] .tbe-configure').click();
  const menu = page.getByRole('group', { name: 'Настройки группы «Рисование»' });
  const width = menu.getByRole('spinbutton', { name: 'Ширина в ячейках' });
  const presets = menu.getByRole('spinbutton', { name: 'Пресеты цвета' });
  const preview = page.getByRole('region', { name: 'Предпросмотр группы «Рисование»' }).locator('.tbe-pv-group');
  await expect(preview).not.toHaveAttribute('data-presets-side', 'right');
  await width.press('End');
  await expect(width).toHaveAttribute('aria-valuetext', '7');
  await expect(preview).toHaveAttribute('data-presets-side', 'right');
  await expect(preview.locator('.style-sep')).toBeHidden();
  await presets.press('ArrowDown');
  await expect(width).toHaveAttribute('aria-valuetext', '6');
  await expect(preview).toHaveAttribute('data-presets-side', 'right');
  await expect(preview.locator('.style-ind')).toHaveCount(2);

  await page.reload();
  await page.locator('#btn-draw').click();
  const grid = page.locator('.ctx-shapes');
  await expect(grid).toHaveAttribute('data-presets-side', 'right');
  const tool = (await grid.locator('[data-shape="partEraser"]').boundingBox())!;
  const preset = (await grid.locator('[data-preset="0"]').boundingBox())!;
  expect(preset.x).toBeGreaterThan(tool.x);
  expect(Math.abs(preset.y - tool.y)).toBeLessThan(2);
});

test('группа с бесцветными инструментами имеет только допустимую ширину', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem(
      'doska.toolbar',
      JSON.stringify({
        items: [
          { type: 'group', id: 'grp-1', name: 'Без цвета', tools: ['spread', 'comment'], columns: 8, presets: 3 },
        ],
        hidden: [],
        keys: {},
      }),
    );
  });
  await page.reload();
  await page.keyboard.press('Control+Comma');
  await page.locator('.sd-nav-item[data-section="toolbar"]').click();
  await page.locator('.tbe [data-group="grp-1"] .tbe-configure').click();
  const menu = page.getByRole('group', { name: 'Настройки группы «Без цвета»' });
  await expect(menu.getByText('Пресеты цвета')).toHaveCount(0);
  const width = menu.getByRole('spinbutton', { name: 'Ширина в ячейках' });
  await width.press('End');
  await expect(width).toHaveAttribute('aria-valuetext', '2');
  const preview = page.getByRole('region', { name: 'Предпросмотр группы «Без цвета»' });
  await expect(preview.locator('.style-ind')).toHaveCount(0);
});

test('узкий и низкий экран сохраняет доступ к инструментам', async ({ page }) => {
  await page.setViewportSize({ width: 330, height: 800 });
  await expect(page.locator('.toolbar-undo')).toBeVisible();
  await expect(page.locator('#btn-more-tools')).toBeVisible();
  await page.setViewportSize({ width: 1100, height: 460 });
  const first = page.locator('.toolbar-island.can-scroll').first();
  const scroller = first.locator('.toolbar-island-content');
  await expect(first).toHaveClass(/more-after/);
  await scroller.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(first).not.toHaveClass(/more-after/);
  await expect(first).toHaveClass(/more-before/);
  const topToolIsWhole = await scroller.evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const tools = Array.from(el.querySelectorAll('.tool')).filter((t) => t.getClientRects().length);
    return tools.some((t) => Math.abs(t.getBoundingClientRect().top - top) <= 1);
  });
  expect(topToolIsWhole).toBe(true);
});

test('на узком экране элементы управления не перекрывают друг друга', async ({ page }) => {
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 667 });
    await expect(page.locator('#btn-home')).toHaveCSS('width', '40px');
    await expect(page.locator('#board')).toHaveCSS('width', `${width}px`);
    await expect(page.locator('#btn-fit')).toBeHidden();
    await expect(page.locator('#view-grid-icon')).toBeHidden();
    const pages = (await page.locator('#btn-pages').boundingBox())!;
    const view = (await page.locator('#bottombar').boundingBox())!;
    const toolbar = (await page.locator('#toolbar').boundingBox())!;
    const tips = (await page.locator('#tips-panel').boundingBox())!;
    expect(pages.x + pages.width).toBeLessThan(view.x);
    expect(toolbar.y + toolbar.height).toBeLessThan(pages.y);
    expect(toolbar.x + toolbar.width).toBeLessThan(tips.x);
  }
  await page.locator('#zoom-label').click();
  await expect(page.locator('#view-menu [data-view="fit"]')).toBeVisible();
  await expect(page.locator('#view-menu [data-view="grid"]')).toBeVisible();
});

for (const side of ['left', 'right'] as const) {
  test(`вертикальная ПИ (${side}) освобождает место при открытии списка страниц`, async ({ board, page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await board.loadToolbarPosition(side);
    const toolbar = page.locator('#toolbar');
    const dock = page.locator('#pages-dock');
    const lowerControl = page.locator(side === 'left' ? '#btn-pages' : '#bottombar');
    const toolbarHeight = async () => (await toolbar.boundingBox())!.height;
    const closedHeight = await toolbarHeight();
    const closedTop = (await lowerControl.boundingBox())!.y;
    const gap = async () => {
      const upper = (await toolbar.boundingBox())!;
      return (await lowerControl.boundingBox())!.y - upper.y - upper.height;
    };
    await expect.poll(gap).toBeGreaterThanOrEqual(5);

    await page.keyboard.press('b');
    await expect(dock).toHaveClass(/\bopen\b/);
    await expect.poll(toolbarHeight).toBeLessThan(closedHeight);
    const tray = page.locator('#pages-tray');
    await expect(tray).toBeVisible();
    const trayHeight = (await tray.boundingBox())!.height;
    await expect.poll(async () => (await lowerControl.boundingBox())!.y).toBeCloseTo(closedTop - trayHeight - 10, 0);
    await expect.poll(gap).toBeGreaterThanOrEqual(5);

    await page.keyboard.press('b');
    await expect(dock).not.toHaveClass(/\bopen\b/);
    await expect.poll(toolbarHeight).toBe(closedHeight);
  });
}

test('Инструменты и Задания переключают открытую левую панель', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem('doska.devMode', '1');
    localStorage.setItem('doska.plan', 'tutor');
  });
  await page.reload();
  const more = page.locator('#btn-more-tools');
  const tasks = page.locator('#btn-tasks');
  const panel = page.locator('#side-panel');
  await more.click();
  await expect(more).toHaveAccessibleName('Скрыть панель');
  await expect(panel).toBeVisible();
  await tasks.click();
  await expect(tasks).toHaveAccessibleName('Свернуть панель');
  await expect(panel).toBeVisible();
  await more.click();
  await expect(panel).toBeVisible();
  await more.click();
  await expect(panel).toBeHidden();
});

test('ручка показывает подсказку сверху и возвращает заголовок после ухода курсора', async ({ page }) => {
  await page.locator('#btn-solids').click();
  const panel = page.locator('.ctx-panel[data-kind="shapes"]');
  const grip = panel.locator('.panel-grip');
  await expect(grip).toHaveClass(/shows-title/);
  await grip.click();
  await expect(grip).not.toHaveClass(/shows-title/);
  const tip = page.locator('#tooltip');
  await expect(tip).toBeVisible({ timeout: 2400 });
  await expect(tip).toHaveAttribute('data-side', 'top');
  await expect(tip).toContainText('Потяните за ручку');
  await page.mouse.move(900, 600);
  await expect(grip).toHaveClass(/shows-title/, { timeout: 3000 });
  await dragGrip(page, grip, 600, 235);
  await expect(panel).toHaveClass(/detached/);
  await grip.press('Space');
  await expect(panel).not.toHaveClass(/detached/);
});

test('панель перетаскивается сразу за заголовок и возвращается по ручке', async ({ page }) => {
  await page.locator('#btn-solids').click();
  const panel = page.locator('.ctx-panel[data-kind="shapes"]');
  const grip = panel.locator('.panel-grip');
  await expect(grip).toHaveClass(/shows-title/);
  await panel.locator('.ctx-shapes .tool').first().scrollIntoViewIfNeeded();
  const start = (await grip.boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 180, start.y + start.height / 2 + 100, { steps: 8 });
  await page.mouse.up();
  await expect(panel).toHaveClass(/detached/);
  await expect(grip).not.toHaveClass(/shows-title/);
  const finish = (await grip.boundingBox())!;
  expect(finish.x - start.x).toBeGreaterThan(80);
  await grip.click();
  await expect(panel).not.toHaveClass(/detached/);
});

test('откреплённая группа не закрывает области управления', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 510 });
  await page.locator('#btn-draw').click();
  const panel = page.locator('.ctx-panel[data-kind="shapes"]');
  const last = panel.locator('[data-preset="2"]');
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await dragGrip(page, panel.locator('.panel-grip'), 2, 1);
  await expect(panel).toHaveClass(/detached/);
  const disjoint = await panel.evaluate((panel) => {
    const box = panel.getBoundingClientRect();
    return [...document.querySelectorAll('#toolbar,#topbar,#pages-dock')].every((element) => {
      const area = element.getBoundingClientRect();
      return box.right <= area.left || box.left >= area.right || box.bottom <= area.top || box.top >= area.bottom;
    });
  });
  expect(disjoint).toBe(true);
});

test('выбор ввода формулы не получает ручку, рукописный режим начинает чёрным', async ({ board, page }) => {
  await page.locator('#btn-draw').click();
  const group = page.locator('.ctx-panel[data-kind="shapes"]');
  await group.locator('[data-preset="1"]').click();
  expect((await board.state()).style.color).not.toBe('#1f2329');
  await page.locator('[data-tool="handwrittenMath"]').click();
  const picker = page.locator('.formula-picker');
  await expect(picker).toBeVisible();
  await expect(picker.locator('.panel-grip')).toHaveCount(0);
  await picker.getByRole('button', { name: /Рукописный ввод/ }).click();
  await expect.poll(async () => (await board.state()).style.color).toBe('#1f2329');
});

test.describe('сенсорный ввод', () => {
  test.use({ hasTouch: true });
  test('подсказка появляется только на первой ручке', async ({ page }) => {
    const group = page.locator('#btn-draw');
    const tip = page.locator('#tooltip');
    await group.tap();
    await expect(tip).toBeVisible();
    await expect(tip).toHaveAttribute('data-side', 'top');
    await expect(tip).toContainText('Потяните за ручку');
    await group.tap();
    await expect(tip).toBeHidden();
    await group.tap();
    await expect(page.locator('.ctx-panel[data-kind="shapes"]')).toBeVisible();
    await expect(tip).toBeHidden();
    await page.reload();
    await group.tap();
    await expect(page.locator('.ctx-panel[data-kind="shapes"]')).toBeVisible();
    await expect(tip).toBeHidden();
  });
});

test('разделители и границы перетаскиваются в списке и меняют превью', async ({ page }) => {
  await page.keyboard.press('Control+Comma');
  await page.locator('.sd-nav-item[data-section="toolbar"]').click();
  const panel = page.locator('.tbe');
  const visible = panel.locator('[data-list="items"]');
  const hidden = panel.locator('[data-list="hidden"]');
  expect((await visible.boundingBox())!.y).toBeLessThan((await hidden.boundingBox())!.y);
  await expect(panel.locator('.tbe-preview-islands')).toHaveCSS('flex-direction', 'column');

  await panel.getByRole('button', { name: 'Добавить разделитель' }).click();
  const separator = visible.locator(':scope > [data-divider-type="separator"]');
  await expect(separator).toHaveCount(1);

  // Короткое окно прокрутки: перемещаем границу на позицию в том же видимом фрагменте.
  const boundary = visible.locator(':scope > [data-divider-type="island"]').last();
  await boundary.scrollIntoViewIfNeeded();
  const comment = visible.locator('[data-tool="comment"]');
  await comment.scrollIntoViewIfNeeded();
  await moveRow(page, boundary.locator('.tbe-grip'), comment, 0.9);
  await expect(visible.locator('[data-tool="comment"] + [data-divider-type="island"]')).toHaveCount(1);

  // Подводим разделитель к группе прокруткой, затем вставляем между инструментами.
  await separator.scrollIntoViewIfNeeded();
  await moveDividerNearDrawing(page, visible, separator);
  const group = visible.locator('[data-group="draw"]');
  await expect(group.locator('[data-divider-type="separator"]')).toHaveCount(1);
  const trigger = panel.getByRole('button', { name: 'Рисование', exact: true });
  await trigger.click();
  await expect(panel.locator('.tbe-pv-group').getByRole('separator')).toHaveCount(2);
  await group.getByRole('button', { name: 'Удалить: разделитель' }).click();
  await expect(group.locator('[data-divider-type="separator"]')).toHaveCount(0);
});

test('новый разделитель и граница перетаскиваются с кнопок, превью остаётся открытым', async ({ page }) => {
  await page.keyboard.press('Control+Comma');
  await page.locator('.sd-nav-item[data-section="toolbar"]').click();
  const editor = page.locator('.tbe');
  const group = editor.locator('[data-group="draw"]');
  await group.getByRole('button', { name: 'Настроить' }).click();
  const preview = editor.locator('.tbe-pv-popover');
  await expect(preview).toBeVisible();

  const add = editor.getByRole('button', { name: 'Добавить разделитель' });
  const start = (await add.boundingBox())!;
  const target = (await group.locator('[data-tool="highlighter"]').boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 45, target.y + target.height / 4, { steps: 10 });
  await expect(preview).toBeVisible();
  await page.mouse.up();
  await expect(group.locator('[data-divider-type="separator"] + [data-tool="highlighter"]')).toHaveCount(1);
  await expect(editor.locator('[data-divider-type="separator"]')).toHaveCount(1);
  await expect(preview.getByRole('separator')).toHaveCount(2);

  const configure = group.getByRole('button', { name: 'Настроить' });
  await configure.click();
  const separator = group.locator('[data-divider-type="separator"]');
  await moveRow(page, separator.locator('.tbe-grip'), group.locator('[data-tool="highlighter"]'), 0.9);
  await expect(group.locator('[data-tool="highlighter"] + [data-divider-type="separator"]')).toHaveCount(1);
  await expect(preview).toBeVisible();

  const addBoundary = editor.getByRole('button', { name: 'Добавить границу островка' });
  const select = editor.locator('[data-list="items"] > [data-tool="select"]');
  await moveRow(page, addBoundary, select, 0.9);
  await expect(editor.locator('[data-list="items"] > [data-tool="select"] + [data-divider-type="island"]')).toHaveCount(
    1,
  );
  await expect(editor.locator('[data-divider-type="island"]')).toHaveCount(3);
  await expect(preview).toBeVisible();

  // Отпускание вне списка отменяет добавление.
  const button = (await add.boundingBox())!;
  await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2);
  await page.mouse.down();
  await page.mouse.move(8, 8, { steps: 10 });
  await page.mouse.up();
  await expect(editor.locator('[data-divider-type="separator"]')).toHaveCount(1);
  await expect(preview).toBeVisible();
});

test('ручка превью меняет высоту, прокрутка остаётся внутри длинного островка', async ({ page }) => {
  await page.keyboard.press('Control+Comma');
  await page.locator('.sd-nav-item[data-section="toolbar"]').click();
  const slider = page.getByRole('slider', { name: 'Доступная высота панели инструментов' });
  const surface = page.locator('.tbe-preview-surface');
  const before = (await surface.boundingBox())!.height;
  const islands = surface.locator('.toolbar-island');
  const shortIsland = islands.nth(1);
  const shortHeight = (await shortIsland.boundingBox())!.height;
  const widths = () => islands.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().width));
  const initialWidths = await widths();
  expect(new Set(initialWidths).size).toBe(1);
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 180, { steps: 10 });
  await page.mouse.up();
  expect((await surface.boundingBox())!.height).toBeLessThan(before);
  await expect(surface).toHaveCSS('overflow-y', 'clip');
  const island = surface.locator('.toolbar-island').first();
  await expect(island).toHaveClass(/more-after/);
  const scroller = island.locator('.toolbar-island-content');
  await scroller.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(island).toHaveClass(/more-before/);
  expect((await shortIsland.boundingBox())!.height).toBe(shortHeight);
  expect(await widths()).toEqual(initialWidths);
  await slider.press('End');
  expect((await surface.boundingBox())!.height).toBe(before);
});

async function moveRow(page: Page, from: Locator, to: Locator, fraction: number): Promise<void> {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 26, b.y + b.height * fraction, { steps: 10 });
  await page.mouse.up();
}

async function moveDividerNearDrawing(page: Page, list: Locator, divider: Locator): Promise<void> {
  const grip = (await divider.locator('.tbe-grip').boundingBox())!;
  const box = (await list.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 30, box.y + 5, { steps: 8 });
  await expect.poll(async () => list.evaluate((node) => node.scrollTop)).toBe(0);
  const marker = (await list.locator('[data-tool="highlighter"]').boundingBox())!;
  await page.mouse.move(marker.x + 24, marker.y + marker.height / 4);
  await page.mouse.up();
}
