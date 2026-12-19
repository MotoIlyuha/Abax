import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

test.use({ toolbarPresets: 3 });

/** PNG заданного размера, нарисованный самим браузером. */
async function makePng(page: Page, w: number, h: number): Promise<Buffer> {
  const b64 = await page.evaluate(([w, h]) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d')!;
    x.fillStyle = '#3366ff';
    x.fillRect(0, 0, w, h);
    return c.toDataURL('image/png').split(',')[1];
  }, [w, h]);
  return Buffer.from(b64, 'base64');
}

test.describe('масштаб в шапке', () => {
  test('мобильное МВВ открывается в Drawer и сохраняет команды и ввод масштаба', async ({ board, page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    const trigger = page.locator('#zoom-label');
    const menu = page.getByRole('dialog', { name: 'Масштаб, вид и взаимодействия' });
    await trigger.click();
    await expect(menu).toBeFocused();
    await expect.poll(async () => {
      const bounds = (await menu.boundingBox())!;
      return Math.round(bounds.y + bounds.height);
    }).toBe(667);
    expect((await menu.boundingBox())!.width).toBe(375);
    await menu.getByRole('button', { name: 'Тип сетки' }).click();
    await expect(menu.getByRole('button', { name: 'Назад' })).toBeFocused();
    await expect(menu.getByRole('heading', { name: 'Тип сетки' })).toBeVisible();
    await expect(menu.locator('[data-level="root"]')).toHaveAttribute('inert', '');
    await page.keyboard.press('Escape');
    await expect(menu.getByRole('button', { name: 'Тип сетки' })).toBeFocused();
    await menu.getByRole('button', { name: 'Взаимодействия' }).click();
    const snap = menu.getByRole('switch', { name: 'Привязка к сетке' });
    const checked = await snap.isChecked();
    await expect(menu.getByRole('button', { name: /^Подсказка:/ })).toHaveCount(4);
    await menu.getByRole('button', { name: 'Подсказка: Привязка к сетке' }).click();
    await expect(page.locator('#toast')).toHaveText('Точки, фигуры и рамки при перемещении встают на узлы сетки');
    expect(await snap.isChecked()).toBe(checked);
    await menu.getByRole('button', { name: 'Назад' }).click();
    await menu.getByRole('button', { name: 'Фон страницы' }).click();
    await menu.getByRole('button', { name: 'Голубой' }).click();
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();

    await trigger.click();
    const input = menu.getByRole('textbox', { name: 'Масштаб, %' });
    await input.fill('125');
    await menu.getByRole('button', { name: 'Применить' }).click();
    await expect(menu).toBeHidden();
    await expect.poll(async () => (await board.state()).camera.zoom).toBeCloseTo(1.25, 4);

    await trigger.click();
    await page.locator('.drawer-backdrop').click({ position: { x: 10, y: 10 } });
    await expect(menu).toBeHidden();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await trigger.click();
    await page.setViewportSize({ width: 900, height: 667 });
    await expect(menu).toBeHidden();
    await trigger.click();
    await expect(page.locator('#bottombar #zoom-input')).toBeFocused();
  });

  test('ширина меню при открытии совпадает с панелью с полем ввода', async ({ board, page }) => {
    expect((await board.state()).settings.animationMode).toBe('enhanced');
    const opening = await page.locator('#zoom-label').evaluate(label => {
      (label as HTMLButtonElement).click();
      const menu = document.getElementById('view-menu')!;
      const group = label.closest('.view-group')!;
      const menuRect = menu.getBoundingClientRect();
      const groupRect = group.getBoundingClientRect();
      return {
        animating: menu.classList.contains('mm-morph'),
        widthDiff: Math.abs(menuRect.width - groupRect.width),
        leftDiff: Math.abs(menuRect.left - groupRect.left),
      };
    });
    expect(opening.animating).toBe(true);
    expect(opening.widthDiff).toBeLessThan(1);
    expect(opening.leftDiff).toBeLessThan(1);
  });

  test('кнопки масштаба применяют выбранный процент при открытом поле ввода', async ({ board, page }) => {
    const menu = page.locator('#view-menu');
    const label = page.locator('#zoom-label');
    const input = page.locator('#zoom-input');

    for (const percent of [50, 800]) {
      await label.click();
      await expect(input).toBeFocused();
      await input.fill('125');
      await menu.getByRole('button', { name: `${percent}%`, exact: true }).click();
      await expect(menu).toBeHidden();
      await expect(input).toHaveCount(0);
      await expect.poll(async () => (await board.state()).camera.zoom).toBeCloseTo(percent / 100, 4);
    }
  });

  test('открытие меню подписи сразу включает ввод - ввод точного значения с проверкой', async ({ board, page }) => {
    const label = page.locator('#zoom-label');
    const input = page.locator('#zoom-input');
    const hint = page.locator('.zoom-hint');
    const openInput = async () => {
      await label.click();
    };
    await openInput();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('100');
    await expect(label).toBeHidden();

    await input.fill('abc');
    await expect(input).toHaveClass(/invalid/);
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(hint).toHaveText('Введите число, например 150');
    // с ошибкой Enter не применяет и поле не закрывает
    await input.press('Enter');
    await expect(input).toBeVisible();
    expect((await board.state()).camera.zoom).toBe(1);

    await input.fill('4');
    await expect(hint).toHaveText('Масштаб - от 5 до 3200%');
    await input.fill('250 %');
    await expect(hint).toBeHidden();
    await expect(input).not.toHaveClass(/invalid/);
    await input.press('Enter');
    await expect(input).toHaveCount(0);
    await expect(label).toHaveText('250%');
    await board.settleCamera();
    expect((await board.state()).camera.zoom).toBe(2.5);

    // Esc — отмена; уход из поля с ошибкой — тоже без изменений
    await openInput();
    await input.fill('80');
    await input.press('Escape');
    await expect(label).toHaveText('250%');
    await openInput();
    await input.fill('99999');
    await input.blur();
    await expect(input).toHaveCount(0);
    expect((await board.state()).camera.zoom).toBe(2.5);

    // дробное — через запятую; масштаб — вокруг центра холста
    const before = await board.state();
    const box = (await board.canvas.boundingBox())!;
    const cx = before.camera.x + box.width / 2 / before.camera.zoom;
    await openInput();
    await input.fill('87,5');
    await input.press('Enter');
    await board.settleCamera();
    const after = (await board.state()).camera;
    expect(after.zoom).toBe(0.875);
    expect(after.x + box.width / 2 / after.zoom).toBeCloseTo(cx, 5);
  });
});

test.describe('надпись в фигуре', () => {
  test('Ctrl+V вставляет текст в надпись фигуры у курсора', async ({ board, page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const r = await board.rect(400, 300, 600, 400);
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('До');
    await page.keyboard.press('Enter');
    await expect(page.locator('.shape-caret')).toBeVisible();

    await page.evaluate(() => navigator.clipboard.writeText(' после\nновая строка'));
    await page.keyboard.press('Control+v');
    const editor = page.locator('#overlay [contenteditable].inplace-edit.shape');
    await expect(editor).toBeFocused();
    expect(await editor.textContent()).toBe('До после\nновая строка');

    await page.keyboard.press('Shift+ArrowLeft');
    await page.evaluate(() => navigator.clipboard.writeText('!'));
    await page.keyboard.press('Control+v');
    await page.keyboard.press('Enter');
    const elements = await board.elements();
    expect(elements).toHaveLength(1);
    expect(elements[0]).toMatchObject({ id: r.id, text: 'До после\nновая строк!' });

    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+v');
    await expect.poll(() => board.count('text')).toBe(1);
  });

  test('нарисованная фигура выделена, курсор стоит - набранное уходит в надпись', async ({ board, page }) => {
    const r = await board.rect(400, 300, 600, 400);
    let st = await board.state();
    expect(st.tool).toBe('select');
    expect(st.selection).toEqual([r.id]);
    await expect(page.locator('.shape-caret')).toBeVisible();

    // буква — не горячая клавиша (V, P…), а начало надписи
    await page.keyboard.type('Vp 1');
    const editor = page.locator('#overlay [contenteditable].inplace-edit.shape');
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText('Vp 1');
    await expect(page.locator('.shape-caret')).toHaveCount(0);
    expect((await board.state()).tool).toBe('select');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('x');
    await page.keyboard.press('Enter');
    await expect(editor).toHaveCount(0);
    expect((await board.elements())[0].text).toBe('Vp 1\nx');
    // после ввода фигура по-прежнему выделена и курсор снова стоит
    st = await board.state();
    expect(st.selection).toEqual([r.id]);
    await expect(page.locator('.shape-caret')).toBeVisible();

    // Enter — дописать; Esc в редакторе — «готово», текст остаётся
    await page.keyboard.press('Enter');
    await expect(editor).toHaveText('Vp 1\nx');
    await page.keyboard.type('y');
    await page.keyboard.press('Escape');
    expect((await board.elements())[0].text).toBe('Vp 1\nxy');
    // второй Esc снимает выделение — горячие клавиши снова работают
    await page.keyboard.press('Escape');
    expect((await board.state()).selection).toEqual([]);
    await expect(page.locator('.shape-caret')).toHaveCount(0);
    await page.keyboard.press('p');
    expect((await board.state()).tool).toBe('pen');

    await page.keyboard.press('Control+z');
    expect((await board.elements())[0].text).toBe('Vp 1\nx');
  });

  test('эллипс и треугольник - с надписью, у линии курсора нет', async ({ board, page }) => {
    for (const [key, shape] of [['o', 'ellipse'], ['y', 'triangle']] as const) {
      await board.tool(key);
      await board.drag([{ x: 300, y: 300 }, { x: 500, y: 450 }]);
      await page.keyboard.type('ab');
      await page.keyboard.press('Enter');
      const els = await board.elements();
      expect(els[els.length - 1]).toMatchObject({ shape, text: 'ab' });
      await page.keyboard.press('Escape');
    }
    await board.tool('l');
    await board.drag([{ x: 300, y: 600 }, { x: 500, y: 650 }]);
    const els = await board.elements();
    expect((await board.state()).selection).toEqual([els[els.length - 1].id]);
    await expect(page.locator('.shape-caret')).toHaveCount(0);
    await page.keyboard.press('p');
    expect((await board.state()).tool).toBe('pen');
  });

  test('двойной клик открывает надпись; стёртая надпись убирается, фигура остаётся', async ({ board, page }) => {
    await board.rect(400, 300, 600, 400);
    await page.keyboard.type('abc');
    await board.click({ x: 800, y: 600 }); // клик мимо фиксирует ввод и снимает выделение
    expect((await board.elements())[0].text).toBe('abc');
    expect((await board.state()).selection).toEqual([]);

    await board.dblclick({ x: 450, y: 320 });
    const editor = page.locator('#overlay [contenteditable].inplace-edit.shape');
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText('abc');
    await editor.fill('');
    await page.keyboard.press('Enter');
    const [r] = await board.elements();
    expect(r).toMatchObject({ type: 'shape', shape: 'rect' });
    expect(r).not.toHaveProperty('text');
  });

  test('Delete удаляет выделенную фигуру, хотя в ней стоит курсор', async ({ board, page }) => {
    await board.rect(400, 300, 600, 400);
    await expect(page.locator('.shape-caret')).toBeVisible();
    await page.keyboard.press('Delete');
    expect(await board.count()).toBe(0);
  });

  test('после поворота Backspace стирает символ надписи, а не фигуру', async ({ board, page }) => {
    await board.rect(400, 300, 600, 400);
    await page.keyboard.type('abc');
    // поворот фиксирует ввод; курсор в надписи остаётся
    await board.drag([{ x: 387, y: 287 }, { x: 470, y: 220 }, { x: 563, y: 237 }], { steps: 10 });
    await expect(page.locator('.shape-caret')).toBeVisible();
    await page.keyboard.press('Backspace');
    const editor = page.locator('#overlay [contenteditable].inplace-edit.shape');
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText('ab');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    const els = await board.elements();
    expect(els).toHaveLength(1);
    expect(els[0]).toMatchObject({ type: 'shape', text: 'a' });
    expect(els[0].rot).toBeCloseTo(Math.PI / 2, 2);
    // у пустой фигуры стирать нечего — Backspace удаляет её
    await page.keyboard.press('Enter');
    await editor.fill('');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Backspace');
    expect(await board.count()).toBe(0);
  });

  test('перенос фигуры не теряет только что набранную надпись', async ({ board, page }) => {
    await board.rect(400, 300, 600, 400);
    await page.keyboard.type('abc');
    await board.drag([{ x: 410, y: 310 }, { x: 510, y: 410 }]);
    expect((await board.elements())[0]).toMatchObject({ x: 500, y: 400, text: 'abc' });
  });
});

test.describe('прозрачность и скругление', () => {
  test('ползунок прозрачности - под цветами; новые элементы его наследуют', async ({ board, page }) => {
    await page.locator('#toolbar [data-ctx="style"]').click();
    const panel = page.locator('.ctx-panel[data-kind="style"]');
    await board.settled();
    const order = await panel.evaluate(p => [...p.children].map(c => c.className));
    expect(order.slice(0, 3)).toEqual(['ctx-bar panel-grip-bar', 'ctx-range ctx-width', 'ctx-scroll']);
    await expect(panel.locator('.ctx-scroll .ctx-opacity')).toHaveCount(1);
    // у толщины — иконка слева и значение справа
    await expect(panel.locator('.ctx-width .ctx-range-icon svg')).toBeVisible();
    await expect(panel.locator('.ctx-width .ctx-range-val')).toHaveText('4');
    const track = panel.locator('.ctx-opacity .ctx-range-track');
    await expect(track).toHaveAttribute('aria-valuetext', '100%');
    await track.scrollIntoViewIfNeeded();
    await board.settled();
    const box = (await track.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const opacity = (await board.state()).style.opacity as number;
    expect(opacity).toBeGreaterThan(0.45);
    expect(opacity).toBeLessThan(0.65);
    await expect(panel.locator('.ctx-opacity .ctx-range-val')).toHaveText(`${Math.round(opacity * 100)}%`);
    // клавиатура: стрелки — по 1%
    await track.press('ArrowRight');
    expect((await board.state()).style.opacity).toBeCloseTo(opacity + 0.01, 5);
    await page.keyboard.press('Escape');
    await board.drag([{ x: 400, y: 300 }, { x: 500, y: 300 }]);
    expect((await board.elements())[0].opacity).toBeCloseTo(opacity + 0.01, 5);
    // радиуса у пера нет — он только в меню выделения прямоугольников и картинок
    await page.locator('#toolbar [data-ctx="style"]').click();
    await expect(panel.locator('.ctx-radius')).toHaveCount(0);

    await page.reload();
    await board.ready();
    await board.tool('p');
    expect((await board.state()).style.opacity).toBeCloseTo(opacity + 0.01, 5);
  });

  test('скругление прямоугольника: ползунок с иконкой уголка, один шаг истории на протягивание', async ({ board, page }) => {
    await board.rect(400, 300, 600, 400);
    await board.quickMenu.locator('[data-ctx="style"]').click();
    const panel = page.locator('.ctx-panel[data-kind="style"]');
    await board.settled();
    const icon = panel.locator('.ctx-radius .ctx-range-icon path');
    await expect(icon).toHaveAttribute('d', 'M5 19V5.00H19');
    const track = panel.locator('.ctx-radius .ctx-range-track');
    await track.hover();
    await expect(page.locator('#tooltip')).toBeVisible();
    await expect(page.locator('#tooltip')).toContainText('Скругление углов');
    await expect(page.locator('#tooltip')).toHaveAttribute('data-side', 'right');
    const box = (await track.boundingBox())!;
    await page.mouse.move(box.x + 1, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2, { steps: 4 });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    const radius = (await board.elements())[0].radius;
    expect(radius).toBeGreaterThan(20);
    expect(radius).toBeLessThan(30);
    await expect(panel.locator('.ctx-radius .ctx-range-val')).toHaveText(String(radius));
    // уголок скруглился
    await expect(icon).toHaveAttribute('d', /A/);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    expect((await board.elements())[0]).not.toHaveProperty('radius');

    // у эллипса скругления нет
    await page.keyboard.press('Escape');
    await board.tool('o');
    await board.drag([{ x: 700, y: 300 }, { x: 800, y: 400 }]);
    await board.quickMenu.locator('[data-ctx="style"]').click();
    await expect(panel.locator('.ctx-opacity')).toBeVisible();
    await expect(panel.locator('.ctx-radius')).toHaveCount(0);
  });

  test('рамка картинки: цвет, толщина, прозрачность и скругление', async ({ board, page }) => {
    const png = await makePng(page, 300, 200);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#btn-image').click()]);
    await chooser.setFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
    await expect.poll(() => board.count('image')).toBe(1);
    // вставленная картинка выделена, текстового курсора у неё нет
    expect((await board.state()).selection).toHaveLength(1);
    await expect(page.locator('.shape-caret')).toHaveCount(0);

    await board.quickMenu.locator('[data-ctx="style"]').click();
    const panel = page.locator('.ctx-panel[data-kind="style"]');
    await expect(panel.locator('.qs-track')).toBeVisible();
    await expect(panel.locator('.ctx-opacity')).toBeVisible();
    await expect(panel.locator('.ctx-radius')).toBeVisible();
    const off = panel.locator('.ctx-frame-off');
    await expect(off).toHaveClass(/active/);
    await expect(off).toHaveAttribute('title', 'Убрать рамку');
    await expect(off).not.toHaveAttribute('draggable', 'true');
    await expect(panel.locator('.ctx-swatches:not(.custom) .ctx-swatch').first()).toHaveClass(/ctx-frame-off/);
    await off.click({ button: 'right' });
    await expect(page.locator('.color-context-menu')).toHaveCount(0);

    await panel.locator('.ctx-swatches:not(.custom) .ctx-swatch[data-c="#ff6464"]').click();
    const width = (await board.state()).style.width;
    expect((await board.elements())[0]).toMatchObject({ color: '#ff6464', width });
    await expect(off).not.toHaveClass(/active/);

    await board.settled();
    const drop = (await panel.locator('.qs-track').boundingBox())!;
    await page.mouse.click(drop.x + drop.width - 1, drop.y + drop.height / 2);
    expect((await board.elements())[0].width).toBeGreaterThan(13);
    await panel.locator('.ctx-opacity .ctx-range-track').scrollIntoViewIfNeeded();
    await board.settled();
    const op = (await panel.locator('.ctx-opacity .ctx-range-track').boundingBox())!;
    await page.mouse.click(op.x + op.width / 2, op.y + op.height / 2);
    expect((await board.elements())[0].opacity).toBeLessThan(0.7);
    await panel.locator('.ctx-radius .ctx-range-track').press('End');
    expect((await board.elements())[0].radius).toBe(50);

    await off.click();
    const img = (await board.elements())[0];
    expect(img).not.toHaveProperty('color');
    expect(img).not.toHaveProperty('width');
    expect(img).not.toHaveProperty('opacity');
    expect(img.radius).toBe(50); // скругление — не рамка, остаётся
    await expect(off).toHaveClass(/active/);
    await page.keyboard.press('Control+z');
    expect((await board.elements())[0]).toMatchObject({ color: '#ff6464', radius: 50 });
  });
});

test.describe('панель инструментов', () => {
  test('заголовок группы инструментов мышью не выделяется', async ({ page }) => {
    await page.locator('#btn-shapes').click();
    const title = page.locator('.ctx-panel .panel-grip');
    await expect(title).toHaveText('Фигуры');
    await title.click({ clickCount: 3 });
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
    await expect(title).toHaveCSS('user-select', 'none');
  });
});
