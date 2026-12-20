import { byTip, expect, test } from './fixtures';

test.describe('выделение и перемещение', () => {
  test('клик выделяет, быстрое меню появляется, повторный клик снимает', async ({ board }) => {
    const r = await board.rect(400, 300, 550, 400);
    await board.tool('v');
    await board.click({ x: 470, y: 350 });
    expect((await board.state()).selection).toEqual([r.id]);
    await expect(board.quickMenu).toBeVisible();
    await board.click({ x: 470, y: 350 });
    expect((await board.state()).selection).toEqual([]);
    await expect(board.quickMenu).toBeHidden();
  });

  test('рамка выделения расширяется и сворачивается, а при уменьшении движения рисуется сразу', async ({ board, page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await board.rect(400, 300, 550, 400);
    await board.click({ x: 700, y: 460 });
    await expect(board.quickMenu).toBeHidden();
    await board.settled();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => {
      const frames: { width: number; opacity: number }[] = [];
      (window as typeof window & { selectionFrames: typeof frames }).selectionFrames = frames;
      const strokeRect = CanvasRenderingContext2D.prototype.strokeRect;
      CanvasRenderingContext2D.prototype.strokeRect = function (x, y, w, h) {
        if (this.canvas.id === 'board' && this.lineWidth === 1.5 && this.getLineDash()[0] === 5) {
          frames.push({ width: w, opacity: this.globalAlpha });
        }
        strokeRect.call(this, x, y, w, h);
      };
    });
    const takeFrames = () => page.evaluate(() =>
      (window as typeof window & { selectionFrames: { width: number; opacity: number }[] }).selectionFrames);
    const resetFrames = () => page.evaluate(() => {
      (window as typeof window & { selectionFrames: unknown[] }).selectionFrames.length = 0;
    });

    const center = await board.screen({ x: 470, y: 350 });
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await expect.poll(async () => (await takeFrames()).some(f => f.opacity > 0 && f.opacity < 1)).toBe(true);
    await page.mouse.up();
    await expect.poll(async () => (await takeFrames()).some(f => f.opacity === 1)).toBe(true);
    const opening = await takeFrames();
    const fullWidth = Math.max(...opening.map(f => f.width));
    expect(opening[0].width).toBeLessThan(fullWidth - 2);
    expect(opening.some(f => f.width < fullWidth - 2 && f.opacity > 0 && f.opacity < 1)).toBe(true);

    await resetFrames();
    await board.click({ x: 700, y: 460 });
    expect((await board.state()).selection).toEqual([]);
    await expect.poll(async () => (await takeFrames()).some(f => f.width < fullWidth - 2 && f.opacity < 1)).toBe(true);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await resetFrames();
    await board.click({ x: 470, y: 350 });
    await expect.poll(async () => (await takeFrames()).at(-1)).toEqual({ width: fullWidth, opacity: 1 });
    expect((await takeFrames()).every(f => f.width === fullWidth && f.opacity === 1)).toBe(true);
  });

  test('несколько выделенных переносятся за пустое место общей рамки', async ({ board }) => {
    const a = await board.rect(400, 300, 450, 350);
    const b = await board.rect(500, 300, 550, 350);
    await board.tool('v');
    await board.drag([{ x: 380, y: 280 }, { x: 560, y: 360 }]);
    expect((await board.state()).selection.sort()).toEqual([a.id, b.id].sort());
    // между объектами пусто, но это внутри общей рамки: клик её не снимает,
    await board.click({ x: 470, y: 325 });
    expect((await board.state()).selection.sort()).toEqual([a.id, b.id].sort());
    // а протягивание переносит выделение целиком
    await board.drag([{ x: 470, y: 325 }, { x: 490, y: 345 }]);
    expect((await board.elements()).map(e => e.x)).toEqual([420, 520]);
    expect((await board.state()).selection.sort()).toEqual([a.id, b.id].sort());
  });

  test('перетаскивание сдвигает элемент, отмена возвращает', async ({ board, page }) => {
    await board.rect(400, 300, 550, 400);
    await board.tool('v');
    await board.drag([{ x: 470, y: 350 }, { x: 570, y: 400 }]);
    expect((await board.elements())[0]).toMatchObject({ x: 500, y: 350 });
    await page.keyboard.press('Control+z');
    expect((await board.elements())[0]).toMatchObject({ x: 400, y: 300 });
  });

  test('штрихи и ломаные сдвигаются по точкам', async ({ board }) => {
    await board.drag([{ x: 400, y: 300 }, { x: 500, y: 300 }]);
    const before = (await board.elements())[0].pts[0];
    await board.tool('v');
    await board.drag([{ x: 450, y: 300 }, { x: 450, y: 380 }]);
    const after = (await board.elements())[0].pts[0];
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y + 80);
  });

  test('рамка выделяет задетые элементы, Shift добавляет и убирает', async ({ board }) => {
    const a = await board.rect(400, 300, 450, 350);
    const b = await board.rect(500, 300, 550, 350);
    const c = await board.rect(700, 500, 750, 550);
    await board.tool('v');
    await board.drag([{ x: 380, y: 280 }, { x: 520, y: 320 }]);
    expect((await board.state()).selection.sort()).toEqual([a.id, b.id].sort());
    await board.click({ x: 720, y: 520 }, { modifiers: ['Shift'] });
    expect((await board.state()).selection).toHaveLength(3);
    await board.click({ x: 420, y: 320 }, { modifiers: ['Shift'] });
    expect((await board.state()).selection.sort()).toEqual([b.id, c.id].sort());
    await board.click({ x: 900, y: 700 }); // мимо — снять всё
    expect((await board.state()).selection).toEqual([]);
  });

  test('Delete и кнопка корзины удаляют выделенное', async ({ board, page }) => {
    await board.rect(400, 300, 450, 350);
    await board.rect(500, 300, 550, 350);
    await board.tool('v');
    await board.click({ x: 420, y: 320 });
    await page.keyboard.press('Delete');
    expect(await board.count()).toBe(1);
    await board.click({ x: 520, y: 320 });
    await byTip(board.quickMenu, 'Удалить (Del)').click();
    expect(await board.count()).toBe(0);
    await page.keyboard.press('Control+z');
    expect(await board.count()).toBe(1);
  });

  test('группировка: клик выделяет всю группу, разгруппировка', async ({ board, page }) => {
    const a = await board.rect(400, 300, 450, 350);
    const b = await board.rect(500, 300, 550, 350);
    await board.tool('v');
    await board.drag([{ x: 380, y: 280 }, { x: 560, y: 360 }]);
    await page.keyboard.press('Control+g');
    const els = await board.elements();
    expect(els[0].groupId).toBeTruthy();
    expect(els[1].groupId).toBe(els[0].groupId);
    await expect(byTip(board.quickMenu, 'Разгруппировать (Ctrl+Shift+G)')).toBeVisible();

    await board.click({ x: 900, y: 700 });
    await board.click({ x: 420, y: 320 });
    expect((await board.state()).selection.sort()).toEqual([a.id, b.id].sort());

    // перемещение группы целиком
    await board.drag([{ x: 420, y: 320 }, { x: 440, y: 340 }]);
    expect((await board.elements()).map(e => e.x)).toEqual([420, 520]);

    await byTip(board.quickMenu, 'Разгруппировать (Ctrl+Shift+G)').click();
    expect((await board.elements()).every(e => !e.groupId)).toBe(true);
    await expect(byTip(board.quickMenu, 'Сгруппировать (Ctrl+G)')).toBeVisible();
    await byTip(board.quickMenu, 'Сгруппировать (Ctrl+G)').click();
    expect((await board.elements())[0].groupId).toBeTruthy();
    await page.keyboard.press('Control+Shift+g');
    expect((await board.elements()).every(e => !e.groupId)).toBe(true);
  });

  test('слои: кнопки «выше/ниже» только при перекрытии', async ({ board }) => {
    const a = await board.rect(400, 300, 500, 400);
    const b = await board.rect(450, 350, 550, 450);
    await board.rect(800, 300, 850, 350);
    await board.tool('v');
    const up = byTip(board.quickMenu, 'Выше на слой; двойной клик - наверх; удержание - закрепить наверху');
    const down = byTip(board.quickMenu, 'Ниже на слой; двойной клик - вниз; удержание - закрепить внизу');
    const order = async () => (await board.elements()).slice(0, 2).map(e => e.id);
    await board.click({ x: 420, y: 320 });
    await expect(up).toBeVisible();
    await expect(down).toHaveCount(0);
    // одиночный клик срабатывает с задержкой: ждёт, не будет ли двойного
    await up.click();
    await expect.poll(order).toEqual([b.id, a.id]);
    await expect(down).toBeVisible();
    await down.click();
    await expect.poll(order).toEqual([a.id, b.id]);

    await board.click({ x: 820, y: 320 }); // одиночный элемент — без стрелок слоёв
    await expect(up).toHaveCount(0);
    await expect(down).toHaveCount(0);
  });

  test('текст: полужирный и курсив из быстрого меню', async ({ board, page }) => {
    await page.setViewportSize({ width: 645, height: 881 });
    await board.tool('t');
    await board.click({ x: 400, y: 300 });
    await page.keyboard.type('Теорема');
    await page.keyboard.press('Enter');
    // вставленный текст сразу выделен, включено выделение
    expect((await board.state()).tool).toBe('select');
    expect((await board.state()).selection).toHaveLength(1);
    const button = board.quickMenu.getByRole('button', { name: 'Форматирование', exact: true });
    const panel = page.getByRole('group', { name: 'Форматирование текста' });
    const panelNode = page.locator('#text-format-panel');
    await expect(button).toHaveText('');
    const menuBefore = await board.quickMenu.boundingBox();
    const openingMorph = await button.evaluate((el: HTMLButtonElement) => {
      el.click();
      return document.getElementById('text-format-panel')?.classList.contains('mm-morph');
    });
    expect(openingMorph).toBe(true);
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.panel-grip')).toHaveCount(0);
    await expect(board.quickMenu.locator('.qm-text-b')).toHaveCount(0);
    expect(await board.quickMenu.boundingBox()).toEqual(menuBefore);
    const bold = panel.locator('.qm-text-b');
    const italic = panel.locator('.qm-text-i');
    const highlight = panel.locator(':scope > .mt-hl');
    const tip = page.locator('#morph-tip .mt-lab.cur');
    await bold.hover();
    await expect(tip).toContainText('Полужирный');
    await expect(highlight).toHaveCSS('opacity', '1');
    const firstTransform = await highlight.evaluate(el => (el as HTMLElement).style.transform);
    await italic.hover();
    await expect(tip).toContainText('Курсив');
    await expect.poll(() => highlight.evaluate(el => (el as HTMLElement).style.transform)).not.toBe(firstTransform);
    await expect(highlight).toHaveCount(1);
    await bold.click();
    await expect(bold).toHaveClass(/active/);
    await italic.click();
    expect((await board.elements())[0]).toMatchObject({ bold: true, italic: true });
    await bold.click();
    expect((await board.elements())[0].bold).toBe(false);
    const closingMorph = await panelNode.evaluate(el => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      return el.matches('.mm-morph.mm-closing');
    });
    expect(closingMorph).toBe(true);
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(panelNode).toHaveCount(0);
    await expect(page.locator('#morph-tip .mt-tip')).toBeHidden();

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await button.click();
    await expect(panel).toBeVisible();
    await expect(panelNode).not.toHaveClass(/mm-morph|mm-in/);
    await page.keyboard.press('Escape');
    await expect(panelNode).toHaveCount(0);
  });
});

test.describe('ручки редактирования', () => {
  test('угловая ручка меняет размер, Shift - с пропорциями', async ({ board }) => {
    await board.rect(400, 300, 600, 400);
    await board.tool('v');
    await board.click({ x: 500, y: 350 });
    await board.drag([{ x: 600, y: 400 }, { x: 700, y: 450 }]);
    expect((await board.elements())[0]).toMatchObject({ x: 400, y: 300, w: 300, h: 150 });
    await board.drag([{ x: 700, y: 450 }, { x: 800, y: 460 }], { modifiers: ['Shift'] });
    const r = (await board.elements())[0];
    expect(r.w / r.h).toBeCloseTo(2, 1);
  });

  test('ручка поворота с примагничиванием к 90°', async ({ board }) => {
    await board.rect(400, 300, 600, 400);
    await board.tool('v');
    await board.click({ x: 500, y: 350 });
    // ручка поворота в 13px левее и выше левого верхнего угла (ROT_HANDLE_OFF_PX); поворот относительный:
    // вектор центр→ручка (-113,-63) поворачиваем на 90° по часовой → (63,-113)
    await board.drag([{ x: 387, y: 287 }, { x: 470, y: 220 }, { x: 563, y: 237 }], { steps: 10 });
    expect((await board.elements())[0].rot).toBeCloseTo(Math.PI / 2, 2);
  });

  test('концы линии', async ({ board }) => {
    await board.tool('l');
    await board.drag([{ x: 400, y: 300 }, { x: 600, y: 300 }]);
    // нарисованная линия сразу выделена — её ручки доступны
    expect((await board.state()).tool).toBe('select');
    expect((await board.state()).selection).toHaveLength(1);
    await board.drag([{ x: 600, y: 300 }, { x: 600, y: 450 }]);
    expect((await board.elements())[0]).toMatchObject({ x: 400, y: 300, w: 200, h: 150 });
  });

  test('ломаная: перенос, вставка и удаление узлов', async ({ board, page }) => {
    await board.tool('k');
    for (const p of [{ x: 400, y: 300 }, { x: 600, y: 300 }, { x: 600, y: 500 }]) await board.click(p);
    await page.keyboard.press('Enter');
    expect((await board.state()).selection).toHaveLength(1);
    // узел
    await board.drag([{ x: 600, y: 500 }, { x: 650, y: 520 }]);
    expect((await board.elements())[0].pts[2]).toMatchObject({ x: 650, y: 520 });
    // середина ребра — вставка узла
    await board.drag([{ x: 500, y: 300 }, { x: 500, y: 250 }]);
    let pts = (await board.elements())[0].pts;
    expect(pts).toHaveLength(4);
    expect(pts[1]).toMatchObject({ x: 500, y: 250 });
    // двойной клик по узлу — удалить
    await board.dblclick({ x: 500, y: 250 });
    pts = (await board.elements())[0].pts;
    expect(pts).toHaveLength(3);
  });

  test('привязка к сетке при перемещении; зажатый Ctrl её временно отключает', async ({ board, page }) => {
    await board.toggleInteraction('Привязка к сетке');
    await board.rect(400, 300, 500, 380);
    await board.tool('v');
    await board.drag([{ x: 450, y: 340 }, { x: 467, y: 353 }]);
    const r = (await board.elements())[0];
    expect(r.x % 40).toBe(0);
    expect(r.y % 40).toBe(0);
    await page.keyboard.down('Control');
    await board.drag([{ x: r.x + 50, y: r.y + 40 }, { x: r.x + 63, y: r.y + 47 }]);
    await page.keyboard.up('Control');
    expect((await board.elements())[0]).toMatchObject({ x: r.x + 13, y: r.y + 7 });
  });
});

test.describe('камера', () => {
  test('масштаб клавишами и метка масштаба', async ({ page }) => {
    await page.keyboard.press('Equal');
    await expect(page.locator('#zoom-label')).toHaveText('125%');
    await page.keyboard.press('Minus');
    await page.keyboard.press('Minus');
    await expect(page.locator('#zoom-label')).toHaveText('80%');
  });

  test('по умолчанию колёсико масштабирует', async ({ board, page }) => {
    const s = await board.screen({ x: 500, y: 400 });
    await page.mouse.move(s.x, s.y);
    await page.mouse.wheel(0, -120);
    await board.settleCamera();
    expect((await board.state()).camera.zoom).toBeGreaterThan(1);
    expect((await board.state()).settings.wheelMode).toBe('zoom');
  });

  test('режим «Прокрутка»: колёсико прокручивает, Ctrl+колёсико - масштаб под курсором', async ({ board, page }) => {
    await page.evaluate(() => localStorage.setItem('doska.settings', JSON.stringify({ toolbarPos: 'left', wheelMode: 'scroll' })));
    await page.reload();
    await board.ready();
    const s = await board.screen({ x: 500, y: 400 });
    await page.mouse.move(s.x, s.y);
    await page.mouse.wheel(0, 120);
    expect((await board.state()).camera).toMatchObject({ x: 0, y: 120, zoom: 1 });
    await page.keyboard.down('Shift');
    await page.mouse.wheel(0, 120);
    await page.keyboard.up('Shift');
    expect((await board.state()).camera).toMatchObject({ x: 120, y: 120 });

    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    await board.settleCamera(); // масштаб плавный — ждём конца движения
    const cam = (await board.state()).camera;
    expect(cam.zoom).toBeGreaterThan(1);
    // точка под курсором осталась на месте
    const box = (await board.canvas.boundingBox())!;
    const sceneX = (s.x - box.x) / cam.zoom + cam.x;
    expect(sceneX).toBeCloseTo(500 + 120, 3);
  });

  test('режим колёсика «Масштаб» из настроек', async ({ board, page }) => {
    await page.locator('#btn-settings').dispatchEvent('click');
    await page.locator('#settings-popover button', { hasText: 'Масштаб' }).click();
    await expect(page.locator('#settings-popover button', { hasText: 'Масштаб' })).toHaveClass(/active/);
    const s = await board.screen({ x: 500, y: 400 });
    await page.mouse.move(s.x, s.y);
    await page.mouse.wheel(0, -120);
    await board.settleCamera();
    expect((await board.state()).camera.zoom).toBeGreaterThan(1);
  });

  test('режим «Масштаб» обрабатывает дробные и диагональные события колёсика', async ({ board, page }) => {
    await page.locator('#btn-settings').dispatchEvent('click');
    await page.locator('#settings-popover button', { hasText: 'Масштаб' }).click();
    for (const [dx, dy] of [[0, -2.5], [1.5, -3.5], [0, -100]]) {
      const before = (await board.state()).camera.zoom;
      await board.canvas.evaluate((canvas, [deltaX, deltaY]) => canvas.dispatchEvent(new WheelEvent('wheel', {
        deltaX, deltaY, bubbles: true, cancelable: true,
      })), [dx, dy]);
      await board.settleCamera();
      expect((await board.state()).camera.zoom).toBeGreaterThan(before);
    }
  });

  test('панорама инструментом, пробелом и средней кнопкой', async ({ board, page }) => {
    await board.tool('h');
    // перед отпусканием курсор стоит: инерции («Плавное движение») нет, перенос точный
    const h0 = await board.screen({ x: 500, y: 400 });
    await page.mouse.move(h0.x, h0.y);
    await page.mouse.down();
    await page.mouse.move(h0.x - 100, h0.y - 50, { steps: 4 });
    await page.waitForTimeout(150);
    await page.mouse.up();
    expect((await board.state()).camera).toMatchObject({ x: 100, y: 50 });

    await board.tool('p');
    await page.keyboard.down('Space');
    const a = await board.screen({ x: 500, y: 400 });
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(a.x + 100, a.y + 50, { steps: 4 });
    await page.waitForTimeout(150);
    await page.mouse.up();
    await page.keyboard.up('Space');
    expect((await board.state()).camera).toMatchObject({ x: 0, y: 0 });
    expect(await board.count()).toBe(0); // пробел не рисует

    await page.mouse.move(a.x, a.y);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(a.x - 30, a.y, { steps: 3 });
    await page.waitForTimeout(150);
    await page.mouse.up({ button: 'middle' });
    expect((await board.state()).camera.x).toBe(30);
  });

  test('«Показать всё» вписывает содержимое', async ({ board, page }) => {
    await board.rect(400, 300, 500, 400);
    // дальний элемент рисуем, отъехав камерой
    for (let i = 0; i < 12; i++) await page.keyboard.press('Minus');
    await board.settleCamera();
    await board.rect(2500, 1700, 2600, 1800);
    expect(await board.count('shape')).toBe(2);
    for (let i = 0; i < 16; i++) await page.keyboard.press('Equal');
    await board.settleCamera();
    expect((await board.state()).camera.zoom).toBeGreaterThan(1.5);
    await page.locator('#btn-fit').click();
    await board.settleCamera();
    const cam = (await board.state()).camera;
    expect(cam.zoom).toBeLessThan(1);
    // оба элемента на экране
    const box = (await board.canvas.boundingBox())!;
    for (const p of [{ x: 400, y: 300 }, { x: 2600, y: 1800 }]) {
      const s = await board.screen(p);
      expect(s.x).toBeGreaterThan(box.x);
      expect(s.x).toBeLessThan(box.x + box.width);
      expect(s.y).toBeGreaterThan(box.y);
      expect(s.y).toBeLessThan(box.y + box.height);
    }
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Digit0'); // пустая страница — центр в нуле
    await board.settleCamera();
    expect((await board.state()).camera.zoom).toBe(1);
  });
});

test.describe('буфер обмена и дублирование', () => {
  test('Ctrl+A выделяет все элементы и включает выделение', async ({ board, page }) => {
    const a = await board.rect(400, 300, 450, 350);
    const b = await board.rect(500, 300, 550, 350);
    await page.keyboard.press('Control+a');
    const st = await board.state();
    expect(st.selection.sort()).toEqual([a.id, b.id].sort());
    expect(st.tool).toBe('select');
    await expect(board.quickMenu).toBeVisible();
    // выделенное сразу двигается вместе
    await board.drag([{ x: 420, y: 320 }, { x: 440, y: 340 }]);
    expect((await board.elements()).map(e => e.x)).toEqual([420, 520]);
  });

  test('Ctrl+C / Ctrl+V копируют выделенное, Ctrl+X вырезает, Ctrl+Z отменяет', async ({ board, page }) => {
    const a = await board.rect(400, 300, 450, 350);
    await board.tool('v');
    await board.click({ x: 420, y: 320 });
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    await expect.poll(() => board.count()).toBe(2);
    const [, copy] = await board.elements();
    expect(copy.id).not.toBe(a.id);
    expect(copy).toMatchObject({ type: 'shape', x: 424, y: 324, w: 50, h: 50 });
    expect((await board.state()).selection).toEqual([copy.id]);
    // повторная вставка — ещё на шаг дальше
    await page.keyboard.press('Control+v');
    await expect.poll(() => board.count()).toBe(3);
    expect((await board.elements())[2]).toMatchObject({ x: 448, y: 348 });
    await page.keyboard.press('Control+z');
    expect(await board.count()).toBe(2);
    // вырезание: оригинал пропадает, вставка — на его место
    await board.click({ x: 420, y: 320 });
    await page.keyboard.press('Control+x');
    expect(await board.count()).toBe(1);
    await page.keyboard.press('Control+v');
    await expect.poll(() => board.count()).toBe(2);
    expect((await board.elements())[1]).toMatchObject({ x: 424, y: 324 });
  });

  test('копирование на другую страницу сохраняет группу', async ({ board, page }) => {
    await board.rect(400, 300, 450, 350);
    await board.rect(500, 300, 550, 350);
    await board.tool('v');
    await board.drag([{ x: 380, y: 280 }, { x: 560, y: 360 }]);
    await page.keyboard.press('Control+g');
    await page.keyboard.press('Control+c');
    await board.addPage();
    await board.tool('Escape');
    await page.keyboard.press('Control+v');
    await expect.poll(() => board.count()).toBe(2);
    const els = await board.elements();
    expect(els.map(e => e.x)).toEqual([400, 500]);
    expect(els[0].groupId).toBeTruthy();
    expect(els[1].groupId).toBe(els[0].groupId);
  });

  test('Ctrl+D и кнопка быстрого меню дублируют выделенное', async ({ board, page }) => {
    await board.rect(400, 300, 450, 350);
    await board.tool('v');
    await board.click({ x: 420, y: 320 });
    await page.keyboard.press('Control+d');
    expect(await board.count()).toBe(2);
    const [, dup] = await board.elements();
    expect(dup).toMatchObject({ x: 424, y: 324 });
    expect((await board.state()).selection).toEqual([dup.id]);
    await byTip(board.quickMenu, 'Дублировать (Ctrl+D)').click();
    expect(await board.count()).toBe(3);
    expect((await board.elements())[2]).toMatchObject({ x: 448, y: 348 });
    await page.keyboard.press('Control+z');
    expect(await board.count()).toBe(2);
  });
});

test.describe('перенос выделенного стрелками', () => {
  test('нажатие - шаг, Shift - крупный шаг; без выделения ничего не двигается; отмена - одним шагом', async ({ board, page }) => {
    await board.rect(400, 300, 550, 400);
    await board.tool('v');
    await page.keyboard.press('ArrowRight');
    expect((await board.elements())[0]).toMatchObject({ x: 400, y: 300 }); // не выделено
    await board.click({ x: 470, y: 350 });
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    expect((await board.elements())[0]).toMatchObject({ x: 401, y: 301 });
    await page.keyboard.press('Shift+ArrowLeft');
    expect((await board.elements())[0]).toMatchObject({ x: 391, y: 301 });
    await page.keyboard.press('Control+z');
    expect((await board.elements())[0]).toMatchObject({ x: 401, y: 301 });
  });

  test('удержание: после паузы едет плавно, отпускание - один шаг истории', async ({ board, page }) => {
    await board.rect(400, 300, 550, 400);
    await board.tool('v');
    await board.click({ x: 470, y: 350 });
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(1000);
    await page.keyboard.up('ArrowRight');
    const x = (await board.elements())[0].x;
    expect(x).toBeGreaterThan(400 + 100);
    expect((await board.elements())[0].y).toBe(300);
    await page.waitForTimeout(150);
    expect((await board.elements())[0].x).toBe(x); // отпустили — остановилось
    await page.keyboard.press('Control+z');
    expect((await board.elements())[0]).toMatchObject({ x: 400, y: 300 });
  });

  test('две соседние стрелки - по диагонали, противоположные - стоят на месте', async ({ board, page }) => {
    await board.rect(400, 300, 550, 400);
    await board.tool('v');
    await board.click({ x: 470, y: 350 });
    await page.keyboard.down('ArrowRight');
    await page.keyboard.down('ArrowDown');
    await page.waitForTimeout(500);
    const before = (await board.elements())[0];
    await page.waitForTimeout(500);
    const after = (await board.elements())[0];
    await page.keyboard.up('ArrowRight');
    await page.keyboard.up('ArrowDown');
    expect(after.x - before.x).toBeGreaterThan(50);
    expect(after.y - before.y).toBeGreaterThan(50);
    expect(Math.abs((after.x - before.x) - (after.y - before.y))).toBeLessThan(3);
    await page.keyboard.press('Control+z');

    await page.keyboard.down('ArrowLeft');
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(500);
    const stopped = (await board.elements())[0];
    await page.waitForTimeout(400);
    const stillStopped = (await board.elements())[0];
    await page.keyboard.up('ArrowLeft');
    await page.keyboard.up('ArrowRight');
    expect(stillStopped.x).toBeCloseTo(stopped.x, 5);
    expect(stillStopped.y).toBe(300);
  });
});

test.describe('размер выделения', () => {
  test('несколько выделенных растягиваются за ручки общей рамки', async ({ board, page }) => {
    const a = await board.rect(400, 300, 450, 350);
    const b = await board.rect(500, 300, 550, 350);
    await board.tool('v');
    await board.drag([{ x: 380, y: 280 }, { x: 560, y: 360 }]);
    expect((await board.state()).selection.sort()).toEqual([a.id, b.id].sort());

    // общая рамка с отступом 4px: тянем правый нижний угол
    await board.drag([{ x: 554, y: 354 }, { x: 654, y: 404 }]);
    const els = await board.elements();
    expect(els[0].w).toBeGreaterThan(50);
    expect(els[0].h).toBeGreaterThan(50);
    expect(els[1].x).toBeGreaterThan(500);
    expect((await board.state()).selection.sort()).toEqual([a.id, b.id].sort());

    await page.keyboard.press('Control+z');
    expect((await board.elements())[0]).toMatchObject({ x: 400, y: 300, w: 50, h: 50 });
  });

  test('штрих без собственных ручек меняет размер за рамку', async ({ board, page }) => {
    await board.drag([{ x: 400, y: 300 }, { x: 500, y: 300 }]);
    await board.tool('v');
    await board.click({ x: 450, y: 300 });
    const before = (await board.elements())[0];
    // правый нижний угол габаритов штриха: запас на толщину и 4px рамки
    const x1 = before.pts[1].x + before.width * 0.8 + 4;
    const y1 = before.pts[1].y + before.width * 0.8 + 4;
    await board.drag([{ x: x1, y: y1 }, { x: x1 + 100, y: y1 + 100 }]);
    const after = (await board.elements())[0];
    expect(after.pts[1].x).toBeGreaterThan(before.pts[1].x);
    expect(after.pts[1].y).toBeGreaterThan(before.pts[1].y);

    await page.keyboard.press('Control+z');
    expect((await board.elements())[0].pts[1]).toMatchObject({ x: before.pts[1].x, y: before.pts[1].y });
  });

  for (const shape of ['line', 'arrow'] as const) {
    test(`концевые ручки «${shape === 'line' ? 'Линия' : 'Стрелка'}» двигают только свой конец`, async ({ board, page }) => {
      await board.groupTool('shapes', shape);
      await board.drag([{ x: 400, y: 300 }, { x: 520, y: 380 }]);
      const created = (await board.elements())[0];
      expect(created).toMatchObject({
        type: 'shape',
        shape: 'line',
        x: 400,
        y: 300,
        w: 120,
        h: 80,
        ...(shape === 'arrow' ? { endCap: 'arrow' } : {}),
      });
      if (shape === 'line') expect(created.endCap).toBeUndefined();
      expect((await board.state()).selection).toEqual([created.id]);

      // тянем начальную ручку за конечную точку: конец остаётся в (520, 380), вектор инвертируется
      await board.drag([{ x: 400, y: 300 }, { x: 580, y: 420 }]);
      let el = (await board.elements())[0];
      expect(el.x).toBeCloseTo(580, 1);
      expect(el.y).toBeCloseTo(420, 1);
      expect(el.x + el.w).toBeCloseTo(520, 1);
      expect(el.y + el.h).toBeCloseTo(380, 1);

      // тянем конечную ручку: начало остаётся в (580, 420)
      await board.drag([{ x: 520, y: 380 }, { x: 440, y: 320 }]);
      el = (await board.elements())[0];
      expect(el.x).toBeCloseTo(580, 1);
      expect(el.y).toBeCloseTo(420, 1);
      expect(el.x + el.w).toBeCloseTo(440, 1);
      expect(el.y + el.h).toBeCloseTo(320, 1);

      // Undo/Redo возвращают оба шага
      await page.keyboard.press('Control+z');
      el = (await board.elements())[0];
      expect(el.x).toBeCloseTo(580, 1);
      expect(el.y).toBeCloseTo(420, 1);
      expect(el.x + el.w).toBeCloseTo(520, 1);
      expect(el.y + el.h).toBeCloseTo(380, 1);

      await page.keyboard.press('Control+z');
      el = (await board.elements())[0];
      expect(el.x).toBeCloseTo(400, 1);
      expect(el.y).toBeCloseTo(300, 1);
      expect(el.x + el.w).toBeCloseTo(520, 1);
      expect(el.y + el.h).toBeCloseTo(380, 1);

      await page.keyboard.press('Control+y');
      el = (await board.elements())[0];
      expect(el.x).toBeCloseTo(580, 1);
      expect(el.y).toBeCloseTo(420, 1);
      expect(el.x + el.w).toBeCloseTo(520, 1);
      expect(el.y + el.h).toBeCloseTo(380, 1);
    });
  }
});

test.describe('множественное выделение: фильтр типов, общие инструменты и поворот группы', () => {
  test('фильтр типов: счётчик, обычный клик и мультивыбор через Ctrl и Shift без перекрытия ПИ и topbar', async ({ board, page }) => {
    const r = await board.rect(360, 260, 440, 320);
    await board.groupTool('shapes', 'arrow');
    await board.drag([{ x: 480, y: 260 }, { x: 560, y: 320 }]);
    const arrow = (await board.elements()).find(e => e.type === 'shape' && e.shape === 'line')!;

    await board.tool('t');
    await board.click({ x: 360, y: 380 });
    await page.keyboard.type('Текст');
    await page.keyboard.press('Enter');
    const txt = (await board.elements()).find(e => e.type === 'text')!;

    await board.tool('n');
    await board.click({ x: 520, y: 400 });
    await page.keyboard.type('Стикер');
    await page.keyboard.press('Enter');
    const sticky = (await board.elements()).find(e => e.type === 'stikyNote')!;

    // Для одного объекта фильтра нет
    await board.tool('v');
    await board.click({ x: 400, y: 290 });
    await expect(board.quickMenu.locator('.qm-filter')).toHaveCount(0);

    // Выделяем все 4 объекта: кнопка фильтра в начале меню со склонением
    await page.keyboard.press('Control+a');
    const filterBtn = board.quickMenu.locator('.qm-filter');
    await expect(filterBtn).toBeVisible();
    await expect(filterBtn).toContainText('Фильтр');
    await expect(filterBtn).toContainText('4 объекта');

    await filterBtn.click();
    const panel = page.locator('#selection-filter-panel');
    await expect(panel).toBeVisible();

    // Прямоугольник и стрелка объединены в одну группу «Фигура» (2)
    const items = panel.locator('.qm-filter-item');
    await expect(items).toHaveCount(3);
    await expect(panel.locator('[data-filter-type="shape"]')).toContainText('Фигура');
    await expect(panel.locator('[data-filter-type="shape"] .qm-filter-qty')).toHaveText('2');
    await expect(panel.locator('[data-filter-type="text"]')).toContainText('Текст');
    await expect(panel.locator('[data-filter-type="text"] .qm-filter-qty')).toHaveText('1');
    await expect(panel.locator('[data-filter-type="stikyNote"]')).toContainText('Липкий стикер');
    await expect(panel.locator('[data-filter-type="stikyNote"] .qm-filter-qty')).toHaveText('1');

    // Не перекрывает topbar и панель инструментов
    const [panelBox, topbarBox, toolbarBox] = await Promise.all([
      panel.boundingBox(),
      page.locator('#topbar').boundingBox(),
      page.locator('#toolbar').boundingBox(),
    ]);
    expect(panelBox).toBeTruthy();
    if (topbarBox) expect(panelBox!.y).toBeGreaterThanOrEqual(topbarBox.y + topbarBox.height - 1);
    if (toolbarBox) {
      const overlapsToolbar =
        panelBox!.x < toolbarBox.x + toolbarBox.width &&
        panelBox!.x + panelBox!.width > toolbarBox.x &&
        panelBox!.y < toolbarBox.y + toolbarBox.height &&
        panelBox!.y + panelBox!.height > toolbarBox.y;
      expect(overlapsToolbar).toBe(false);
    }

    // Ctrl+клик снимает «Липкий стикер», меню остаётся открытым
    await panel.locator('[data-filter-type="stikyNote"]').click({ modifiers: ['Control'] });
    await expect(panel).toBeVisible();
    await expect(panel.locator('[data-filter-type="stikyNote"]')).toHaveAttribute('aria-checked', 'false');
    expect((await board.state()).selection.sort()).toEqual([r.id, arrow.id, txt.id].sort());
    await expect(filterBtn).toContainText('3 объекта');

    // Shift+клик снимает «Текст» — остаются только фигуры
    await panel.locator('[data-filter-type="text"]').click({ modifiers: ['Shift'] });
    await expect(panel).toBeVisible();
    expect((await board.state()).selection.sort()).toEqual([r.id, arrow.id].sort());

    // Последний оставшийся тип снять нельзя
    await panel.locator('[data-filter-type="shape"]').click({ modifiers: ['Control'] });
    expect((await board.state()).selection.sort()).toEqual([r.id, arrow.id].sort());
    await expect(panel.locator('[data-filter-type="shape"]')).toHaveAttribute('aria-checked', 'true');

    // Shift+клик возвращает «Липкий стикер» в мультивыбор
    await panel.locator('[data-filter-type="stikyNote"]').click({ modifiers: ['Shift'] });
    expect((await board.state()).selection.sort()).toEqual([r.id, arrow.id, sticky.id].sort());

    // Обычный клик оставляет только выбранный тип и закрывает список
    await panel.locator('[data-filter-type="shape"]').click();
    await expect(panel).toHaveCount(0);
    expect((await board.state()).selection.sort()).toEqual([r.id, arrow.id].sort());
    await expect(filterBtn).toContainText('2 объекта');

    // Внешнее изменение выделения корректно сбрасывает фильтр
    await board.click({ x: 850, y: 650 });
    expect((await board.state()).selection).toEqual([]);
    await expect(board.quickMenu).toBeHidden();
  });

  test('контекстное меню и ЦТ показывают только общие инструменты (.every)', async ({ board, page }) => {
    await board.rect(360, 260, 460, 340);
    await board.tool('t');
    await board.click({ x: 520, y: 280 });
    await page.keyboard.type('Привет');
    await page.keyboard.press('Enter');

    // Прямоугольник + текст: ЦТ без толщины, без скругления и без вкладок Рамка/Заливка; текстовых кнопок форматирования нет
    await page.keyboard.press('Control+a');
    const styleBtn = board.quickMenu.locator('.qm-style');
    await expect(styleBtn).toBeVisible();
    await expect(styleBtn).toHaveAttribute('aria-label', 'Палитра');
    await expect(board.quickMenu.locator('.qm-format-toggle')).toHaveCount(0);
    await expect(board.quickMenu.locator('.qm-font')).toHaveCount(0);
    await expect(board.quickMenu.locator('.qm-align')).toHaveCount(0);

    await styleBtn.click();
    const stylePanel = page.locator('.ctx-panel[data-kind="style"]');
    await expect(stylePanel).toBeVisible();
    await expect(stylePanel.locator('.ctx-width')).toHaveCount(0);
    await expect(stylePanel.locator('.ctx-radius')).toHaveCount(0);
    await expect(stylePanel.locator('.ctx-color-tabs')).toHaveCount(0);
    await expect(stylePanel.locator('.ctx-opacity')).toHaveCount(1);
    await page.keyboard.press('Escape');

    // Добавляем таблицу к выделению: снимаем фокус таблицы кликом мимо, затем выделяем все 3 объекта — ЦТ исчезает полностью
    await board.tool('j');
    await board.click({ x: 660, y: 260 });
    await board.tool('v');
    await board.click({ x: 100, y: 650 });
    await page.keyboard.press('Control+a');
    expect((await board.state()).selection).toHaveLength(3);
    await expect(board.quickMenu.locator('.qm-style')).toHaveCount(0);
    await expect(byTip(board.quickMenu, 'Удалить (Del)')).toBeVisible();
    await expect(byTip(board.quickMenu, 'Сгруппировать (Ctrl+G)')).toBeVisible();
  });

  test('счётчик сторон основания qm-sides показывается только если все выделенные объекты — тела с настраиваемым основанием', async ({ board, page }) => {
    await board.groupTool('solids', 'prism');
    await board.drag([{ x: 350, y: 280 }, { x: 430, y: 360 }]);
    await board.groupTool('solids', 'pyramid');
    await board.drag([{ x: 480, y: 280 }, { x: 560, y: 360 }]);

    // Призма + пирамида: qm-sides есть
    await board.tool('v');
    await page.keyboard.press('Control+a');
    await expect(board.quickMenu.locator('.qm-sides')).toBeVisible();

    // Добавляем куб: qm-sides исчезает
    await board.groupTool('solids', 'cube');
    await board.drag([{ x: 610, y: 280 }, { x: 690, y: 360 }]);
    await board.tool('v');
    await page.keyboard.press('Control+a');
    await expect(board.quickMenu.locator('.qm-sides')).toHaveCount(0);
  });

  test('поворот группы поворачивает фигуры и стрелки вокруг общего центра одним шагом Undo/Redo и сохраняется', async ({ board, page }) => {
    // Прямоугольник (400..460, 300..360) и стрелка (540, 300) -> (600, 360)
    await board.rect(400, 300, 460, 360);
    await board.groupTool('shapes', 'arrow');
    await board.drag([{ x: 540, y: 300 }, { x: 600, y: 360 }]);
    await board.tool('v');
    await page.keyboard.press('Control+a');

    const before = await board.elements();
    const beforeRect = before.find(e => e.shape === 'rect')!;
    const beforeArrow = before.find(e => e.shape === 'line')!;

    // Ручка поворота общей рамки: (x0 - 4 - 13, y0 - 4 - 13); центр группы ≈ (500, 330)
    const cx = 500;
    const cy = 330;
    const hx = 400 - 17;
    const hy = 300 - 17;
    // Поворачиваем вектор (hx - cx, hy - cy) на +90° по часовой: (dx, dy) => (-dy, dx)
    const dx = hx - cx;
    const dy = hy - cy;
    const endX = cx - dy;
    const endY = cy + dx;

    await board.drag([{ x: hx, y: hy }, { x: cx, y: cy - 120 }, { x: endX, y: endY }], { steps: 10 });

    const after = await board.elements();
    const afterRect = after.find(e => e.id === beforeRect.id)!;
    const afterArrow = after.find(e => e.id === beforeArrow.id)!;

    // Прямоугольник повернулся на 90° (сработал магнит к 45°/90°)
    expect(afterRect.rot).toBeCloseTo(Math.PI / 2, 2);
    // Стрелка повернулась по концам без поля rot: вектор (60, 60) повернулся на +90° в (-60, 60)
    expect(afterArrow.rot).toBeUndefined();
    expect(afterArrow.w).toBeCloseTo(-beforeArrow.h, 1);
    expect(afterArrow.h).toBeCloseTo(beforeArrow.w, 1);
    // Жёсткий поворот вокруг общего центра: относительный вектор от центра прямоугольника до начала стрелки повернулся на +90°
    const relX0 = beforeArrow.x - (beforeRect.x + beforeRect.w / 2);
    const relY0 = beforeArrow.y - (beforeRect.y + beforeRect.h / 2);
    const relX1 = afterArrow.x - (afterRect.x + afterRect.w / 2);
    const relY1 = afterArrow.y - (afterRect.y + afterRect.h / 2);
    expect(relX1).toBeCloseTo(-relY0, 1);
    expect(relY1).toBeCloseTo(relX0, 1);

    // Сохранение и перезагрузка
    await expect.poll(async () => (await board.state()).dirty).toBe(false);
    await page.reload();
    await board.ready();
    const reloaded = await board.elements();
    expect(reloaded.find(e => e.id === beforeRect.id)!.rot).toBeCloseTo(Math.PI / 2, 1);
    expect(reloaded.find(e => e.id === beforeArrow.id)!.x).toBeCloseTo(afterArrow.x, 1);

    // После перезагрузки повторим поворот с Shift (15°) и проверим один шаг Undo/Redo
    await board.tool('v');
    await page.keyboard.press('Control+a');
    const preShift = await board.elements();
    const preShiftRect = preShift.find(e => e.id === beforeRect.id)!;
    const box2 = await page.evaluate(() => {
      const els = (window as any).__doska.state.board.elements;
      // берём фактический AABB через уже известные габариты повернутых объектов
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const e of els) {
        if (e.shape === 'line') {
          x0 = Math.min(x0, e.x, e.x + e.w); x1 = Math.max(x1, e.x, e.x + e.w);
          y0 = Math.min(y0, e.y, e.y + e.h); y1 = Math.max(y1, e.y, e.y + e.h);
        } else {
          x0 = Math.min(x0, e.x); x1 = Math.max(x1, e.x + e.w);
          y0 = Math.min(y0, e.y); y1 = Math.max(y1, e.y + e.h);
        }
      }
      return { x0, y0, x1, y1 };
    });
    const cx2 = (box2.x0 + box2.x1) / 2;
    const cy2 = (box2.y0 + box2.y1) / 2;
    const hx2 = box2.x0 - 17;
    const hy2 = box2.y0 - 17;
    const ang15 = Math.PI / 12;
    const dx2 = hx2 - cx2;
    const dy2 = hy2 - cy2;
    await board.drag(
      [{ x: hx2, y: hy2 }, { x: cx2 + dx2 * Math.cos(ang15) - dy2 * Math.sin(ang15), y: cy2 + dx2 * Math.sin(ang15) + dy2 * Math.cos(ang15) }],
      { modifiers: ['Shift'], steps: 8 },
    );
    const shiftedRect = (await board.elements()).find(e => e.id === beforeRect.id)!;
    expect(shiftedRect.rot).toBeCloseTo(preShiftRect.rot + ang15, 1);

    // Один шаг Undo возвращает исходное положение до Shift-поворота
    await page.keyboard.press('Control+z');
    expect((await board.elements()).find(e => e.id === beforeRect.id)!.rot).toBeCloseTo(preShiftRect.rot, 2);
    await page.keyboard.press('Control+y');
    expect((await board.elements()).find(e => e.id === beforeRect.id)!.rot).toBeCloseTo(shiftedRect.rot, 2);
  });

  test('ортогональная линия сохраняет форму при повороте группы и остаётся редактируемой после загрузки', async ({ board, page }) => {
    await board.rect(400, 300, 460, 360);
    await board.tool('l');
    await board.drag([{ x: 540, y: 300 }, { x: 600, y: 360 }]);
    await byTip(board.quickMenu, 'Палитра').click();
    await page.locator('.ctx-panel[data-kind="style"]').getByRole('radio', { name: 'Ступенчатая (ортогональная)' }).click();
    await board.tool('v');
    await board.click({ x: 800, y: 650 });
    await page.keyboard.press('Control+a');
    const before = (await board.elements()).find(e => e.shape === 'line')!;
    const angle = Math.PI / 4;
    const rotate = (x: number, y: number) => ({
      x: 500 + (x - 500) * Math.cos(angle) - (y - 330) * Math.sin(angle),
      y: 330 + (x - 500) * Math.sin(angle) + (y - 330) * Math.cos(angle),
    });
    await board.drag([{ x: 383, y: 283 }, rotate(383, 283)], { steps: 10 });
    const after = (await board.elements()).find(e => e.id === before.id)!;
    expect(after.orthoAngle).toBeCloseTo(angle, 2);
    expect(after.pts).toHaveLength(2);
    for (const [i, p] of [rotate(570, 300), rotate(570, 360)].entries()) {
      expect(after.x + after.pts[i].x).toBeCloseTo(p.x, 0);
      expect(after.y + after.pts[i].y).toBeCloseTo(p.y, 0);
    }
    await page.keyboard.press('Control+z');
    expect((await board.elements()).find(e => e.id === before.id)!.pts).toBeUndefined();
    await page.keyboard.press('Control+y');
    await expect.poll(async () => (await board.state()).dirty).toBe(false);
    await page.reload();
    await board.ready();
    const loaded = (await board.elements()).find(e => e.id === before.id)!;
    expect(loaded.orthoAngle).toBeCloseTo(angle, 2);
    expect(loaded.pts).toEqual(after.pts);
    await board.tool('v');
    const mid = rotate(555, 300);
    await board.click(mid);
    await board.drag([mid, { x: mid.x - 20 * Math.sin(angle), y: mid.y + 20 * Math.cos(angle) }]);
    expect((await board.elements()).find(e => e.id === before.id)!.pts).not.toEqual(after.pts);
  });

  test('неповорачиваемые элементы остаются на месте, а группа без поворачиваемых не создаёт шаг Undo', async ({ board, page }) => {
    const r = await board.rect(360, 260, 440, 320);
    await board.tool('t');
    await board.click({ x: 500, y: 280 });
    await page.keyboard.type('Неподвижный');
    await page.keyboard.press('Enter');
    const txt = (await board.elements()).find(e => e.type === 'text')!;

    await board.tool('v');
    await page.keyboard.press('Control+a');

    // Общий bbox содержит rect (360..440, 260..320) и text (с 500, 280)
    const hx = 360 - 17;
    const hy = 260 - 17;
    await board.drag([{ x: hx, y: hy }, { x: 500, y: 150 }, { x: 640, y: 240 }], { steps: 10 });

    const afterMix = await board.elements();
    const afterRect = afterMix.find(e => e.id === r.id)!;
    const afterTxt = afterMix.find(e => e.id === txt.id)!;
    expect(afterRect.rot).toBeTruthy();
    expect(afterTxt).toMatchObject({ x: txt.x, y: txt.y, text: txt.text });

    // Удаляем прямоугольник и добавляем липкий стикер: остаются только неповорачиваемые элементы (текст + стикер)
    await board.click({ x: 900, y: 650 });
    await page.keyboard.press('Control+z'); // откатываем поворот
    await board.click({ x: 400, y: 290 });
    await page.keyboard.press('Delete');

    await board.tool('n');
    await board.click({ x: 650, y: 360 });
    await page.keyboard.type('Стикер');
    await page.keyboard.press('Enter');
    const beforeNonRot = await board.elements();
    expect(beforeNonRot).toHaveLength(2);

    await board.tool('v');
    await page.keyboard.press('Control+a');
    // Тянем ручку поворота общей рамки
    const minX = Math.min(...beforeNonRot.map(e => e.x));
    const minY = Math.min(...beforeNonRot.map(e => e.y));
    await board.drag([{ x: minX - 17, y: minY - 17 }, { x: minX + 200, y: minY - 120 }], { steps: 8 });

    // Элементы не изменились
    expect(await board.elements()).toEqual(beforeNonRot);
    // И лишний шаг Undo не создался: Ctrl+Z сразу отменяет добавление стикера
    await page.keyboard.press('Control+z');
    expect(await board.count()).toBe(1);
  });
});
