import { expect, test } from './fixtures';

test.use({ toolbarPresets: 3 });

test.describe('новый пользователь', () => {
  test.use({ initialTool: null });

  test('новый пользователь получает проект с одной страницей', async ({ board, page }) => {
    await expect(page).toHaveTitle('Abax');
    const s = await board.state();
    expect(s.project.name).toBe('Проект 1');
    expect(s.project.pages.map(p => p.name)).toEqual(['Страница 1']);
    expect(s.tool).toBe('select');
    await expect(page.locator('#page-name')).toHaveValue('Страница 1');
    await expect(page.locator('#project-name')).toHaveValue('Проект 1');
    await expect(page.locator('#toolbar .tool[data-tool="select"]')).toHaveClass(/active/);
    await expect(page.locator('#btn-undo')).toBeDisabled();
    await expect(page.locator('#btn-redo')).toBeDisabled();
    await expect(page.locator('#zoom-label')).toHaveText('100%');
  });
});

test.describe('загрузка', () => {
  test('последний открытый проект восстанавливается после перезагрузки', async ({ board, page }) => {
    await board.drag([{ x: 400, y: 300 }, { x: 500, y: 350 }]);
    await board.saved();
    const id = (await board.state()).project.id;
    await page.reload();
    await board.ready();
    expect((await board.state()).project.id).toBe(id);
    expect(await board.count('stroke')).toBe(1);
  });
});

test.describe('перо и маркер', () => {
  for (const [key, tool] of [['p', 'pen'], ['m', 'highlighter']] as const) {
    test(`правая кнопка временно стирает штрих: ${tool}`, async ({ board, page }) => {
      await board.tool(key);
      await board.drag([{ x: 400, y: 300 }, { x: 600, y: 300 }]);
      await board.move({ x: 500, y: 280 });
      await page.mouse.down({ button: 'right' });
      await board.move({ x: 500, y: 320 }, 6);
      expect((await board.state()).tool).toBe(tool);
      await page.mouse.up({ button: 'right' });
      expect(await board.count('stroke')).toBe(2);
      await page.keyboard.press('Control+z');
      expect(await board.count('stroke')).toBe(1);
      await board.drag([{ x: 400, y: 400 }, { x: 600, y: 400 }]);
      expect(await board.count('stroke')).toBe(2);
      expect((await board.elements())[1].tool).toBe(tool);
    });
  }

  test('перо рисует штрих текущим цветом и толщиной', async ({ board }) => {
    await board.drag([{ x: 400, y: 300 }, { x: 500, y: 320 }, { x: 600, y: 400 }]);
    const [s] = await board.elements();
    expect(s).toMatchObject({ type: 'stroke', tool: 'pen', color: '#1f2329', width: 4 });
    expect(s.pts.length).toBeGreaterThan(3);
    expect(s.pts[0].x).toBeCloseTo(400, 0);
    expect(s.pts[0].y).toBeCloseTo(300, 0);
  });

  test('клик пером ставит точку', async ({ board }) => {
    await board.click({ x: 450, y: 450 });
    const [s] = await board.elements();
    expect(s.pts).toHaveLength(1);
  });

  test('маркер - широкий полупрозрачный штрих', async ({ board, page }) => {
    await board.tool('m');
    await expect(page.locator('#btn-draw')).toHaveAttribute('data-shape', 'highlighter');
    await board.drag([{ x: 400, y: 300 }, { x: 600, y: 300 }]);
    const [s] = await board.elements();
    expect(s).toMatchObject({ tool: 'highlighter', width: 4 * 3.2 });
  });

  test('выбор инструмента кликом по тулбару', async ({ board, page }) => {
    for (const id of ['select', 'text']) {
      await page.locator(`.tool[data-tool="${id}"]`).click();
      expect((await board.state()).tool).toBe(id);
      await expect(page.locator(`.tool[data-tool="${id}"]`)).toHaveClass(/active/);
    }
    // перо, маркер и оба ластика — в одной группе «Рисование»
    for (const id of ['highlighter', 'eraser', 'partEraser', 'pen']) {
      await board.groupTool('draw', id);
      await expect(page.locator('#btn-draw')).toHaveClass(/active/);
      await expect(page.locator('#btn-draw')).toHaveAttribute('data-shape', id);
    }
    await expect(page.locator('#toolbar .tool[data-tool="pen"]')).toHaveCount(0);
  });

  test('горячие клавиши инструментов', async ({ board }) => {
    const map: Record<string, string> = {
      v: 'select', p: 'pen', m: 'highlighter', e: 'eraser', x: 'partEraser', h: 'pan', t: 'text', r: 'rect', o: 'ellipse',
      y: 'triangle', l: 'line', a: 'arrow', i: 'laser', k: 'poly', n: 'stikyNote', s: 'spread',
    };
    for (const [key, tool] of Object.entries(map)) {
      await board.tool(key);
      expect((await board.state()).tool, `клавиша ${key}`).toBe(tool);
    }
  });
});

test.describe('отмена и повтор', () => {
  test('кнопки и сочетания клавиш', async ({ board, page }) => {
    await board.drag([{ x: 400, y: 300 }, { x: 500, y: 300 }]);
    await board.drag([{ x: 400, y: 400 }, { x: 500, y: 400 }]);
    expect(await board.count()).toBe(2);
    await expect(page.locator('#btn-undo')).toBeEnabled();

    await page.locator('#btn-undo').click();
    expect(await board.count()).toBe(1);
    await expect(page.locator('#btn-redo')).toBeEnabled();
    await page.locator('#btn-redo').click();
    expect(await board.count()).toBe(2);

    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    expect(await board.count()).toBe(0);
    await expect(page.locator('#btn-undo')).toBeDisabled();
    await page.keyboard.press('Control+y');
    expect(await board.count()).toBe(1);
    await page.keyboard.press('Control+Shift+z');
    expect(await board.count()).toBe(2);
    await expect(page.locator('#btn-redo')).toBeDisabled();
  });
});

test.describe('фигуры', () => {
  test('прямоугольник через панель «Фигуры»', async ({ board, page }) => {
    await board.groupTool('shapes', 'rect');
    await expect(page.locator('#btn-shapes')).toHaveClass(/active/);
    await expect(page.locator('#ctx-layer .ctx-panel[data-kind="shapes"]')).toBeVisible();
    await board.drag([{ x: 600, y: 500 }, { x: 400, y: 300 }]); // протягивание в обратную сторону
    const [r] = await board.elements();
    expect(r).toMatchObject({ type: 'shape', shape: 'rect', x: 400, y: 300, w: 200, h: 200, width: 4 });
  });

  for (const [key, shape] of [['o', 'ellipse'], ['y', 'triangle']] as const) {
    test(`${shape}: клавиша ${key.toUpperCase()}`, async ({ board, page }) => {
      await board.tool(key);
      await board.drag([{ x: 400, y: 300 }, { x: 550, y: 380 }]);
      const [el] = await board.elements();
      expect(el).toMatchObject({ shape, x: 400, y: 300, w: 150, h: 80 });
      // кнопка группы показывает иконку последнего инструмента
      await expect(page.locator('#btn-shapes')).toHaveAttribute('data-shape', shape);
    });
  }

  test('линия и стрелка сохраняют направление', async ({ board }) => {
    await board.tool('l');
    await board.drag([{ x: 600, y: 400 }, { x: 400, y: 300 }]);
    await board.tool('a');
    await board.drag([{ x: 400, y: 500 }, { x: 600, y: 450 }]);
    const [l, a] = await board.elements();
    expect(l).toMatchObject({ shape: 'line', x: 600, y: 400, w: -200, h: -100 });
    expect(l.endCap).toBeUndefined();
    expect(a).toMatchObject({ shape: 'line', endCap: 'arrow', x: 400, y: 500, w: 200, h: -50 });
  });

  test('Shift: квадрат и линия под 45°', async ({ board }) => {
    await board.tool('r');
    await board.drag([{ x: 400, y: 300 }, { x: 500, y: 340 }], { modifiers: ['Shift'] });
    await board.tool('l');
    await board.drag([{ x: 400, y: 500 }, { x: 500, y: 590 }], { modifiers: ['Shift'] });
    const [sq, ln] = await board.elements();
    expect(sq.w).toBe(sq.h);
    expect(Math.abs(ln.w)).toBeCloseTo(Math.abs(ln.h), 5);
  });

  test('Alt: от центра', async ({ board }) => {
    await board.tool('r');
    await board.drag([{ x: 500, y: 400 }, { x: 560, y: 440 }], { modifiers: ['Alt'] });
    const [r] = await board.elements();
    expect(r).toMatchObject({ x: 440, y: 360, w: 120, h: 80 });
  });

  test('случайный клик фигурой ничего не создаёт', async ({ board }) => {
    await board.tool('r');
    await board.click({ x: 500, y: 400 });
    expect(await board.count()).toBe(0);
  });
});

test.describe('ломаная', () => {
  const pts = [{ x: 400, y: 300 }, { x: 600, y: 300 }, { x: 600, y: 450 }];

  test('Enter завершает открытую ломаную', async ({ board, page }) => {
    await board.tool('k');
    for (const p of pts) await board.click(p);
    await board.move({ x: 500, y: 500 });
    expect((await board.state()).livePoly).toBe(3);
    await page.keyboard.press('Enter');
    const [el] = await board.elements();
    expect(el).toMatchObject({ type: 'poly', closed: false });
    expect(el.pts).toHaveLength(3);
  });

  test('клик по первой точке замыкает контур', async ({ board }) => {
    await board.tool('k');
    for (const p of pts) await board.click(p);
    await board.click({ x: 403, y: 302 });
    const [el] = await board.elements();
    expect(el).toMatchObject({ closed: true });
    expect(el.pts).toHaveLength(3);
  });

  test('двойной клик и правая кнопка завершают, Esc отменяет', async ({ board, page }) => {
    await board.tool('k');
    await board.click(pts[0]);
    await board.dblclick(pts[1]);
    expect(await board.count('poly')).toBe(1);
    // готовая ломаная выделена, включено выделение
    expect((await board.state()).tool).toBe('select');
    expect((await board.state()).selection).toHaveLength(1);

    await board.tool('k');
    await board.click(pts[0]);
    await board.click(pts[1]);
    await board.click(pts[2], { button: 'right' });
    expect(await board.count('poly')).toBe(2);

    await board.tool('k');
    await board.click(pts[0]);
    await board.click(pts[1]);
    await page.keyboard.press('Escape');
    expect((await board.state()).livePoly).toBeNull();
    expect(await board.count('poly')).toBe(2);
  });
});

test.describe('раздвинуть', () => {
  test('всё, что ниже линии нажатия, сдвигается вниз одним шагом истории', async ({ board, page }) => {
    await board.drag([{ x: 400, y: 300 }, { x: 600, y: 300 }]);
    await board.drag([{ x: 400, y: 450 }, { x: 600, y: 450 }]);
    await board.drag([{ x: 400, y: 600 }, { x: 600, y: 600 }]);
    await board.tool('s');
    await expect(page.locator('.tool[data-tool="spread"]')).toHaveClass(/active/);
    await expect(board.canvas).toHaveCSS('cursor', 'row-resize');
    await board.drag([{ x: 300, y: 400 }, { x: 300, y: 520 }]);
    const ys = (await board.elements()).map(e => Math.round((e as any).pts[0].y));
    expect(ys).toEqual([300, 570, 720]);
    await page.keyboard.press('Control+z');
    const back = (await board.elements()).map(e => Math.round((e as any).pts[0].y));
    expect(back).toEqual([300, 450, 600]);
  });

  test('вверх не сжимает', async ({ board }) => {
    await board.drag([{ x: 400, y: 450 }, { x: 600, y: 450 }]);
    await board.tool('s');
    await board.drag([{ x: 300, y: 400 }, { x: 300, y: 250 }]);
    expect(Math.round(((await board.elements())[0] as any).pts[0].y)).toBe(450);
  });
});

test.describe('ластик', () => {
  test('стирает задетые элементы одним действием истории', async ({ board, page }) => {
    await board.drag([{ x: 400, y: 300 }, { x: 600, y: 300 }]);
    await board.drag([{ x: 400, y: 400 }, { x: 600, y: 400 }]);
    await board.drag([{ x: 400, y: 600 }, { x: 600, y: 600 }]);
    await board.tool('e');
    // одно резкое движение: между событиями мыши линии тоже стираются
    await board.drag([{ x: 500, y: 250 }, { x: 500, y: 450 }], { steps: 1 });
    expect(await board.count()).toBe(1);
    await page.keyboard.press('Control+z');
    expect(await board.count()).toBe(3);
  });

  test('мимо элементов ничего не меняет', async ({ board, page }) => {
    await board.drag([{ x: 400, y: 300 }, { x: 600, y: 300 }]);
    await board.tool('e');
    await board.drag([{ x: 400, y: 600 }, { x: 600, y: 600 }]);
    expect(await board.count()).toBe(1);
    await page.keyboard.press('Control+z'); // отменяется сам штрих, а не «пустое» стирание
    expect(await board.count()).toBe(0);
  });

  test('объектный ластик маленький, курсор - его иконка', async ({ board, page }) => {
    await board.drag([{ x: 400, y: 300 }, { x: 600, y: 300 }]);
    await board.tool('e');
    await expect(board.canvas).toHaveCSS('cursor', /^url\("data:image\/svg\+xml.*\) 6 18, crosshair$/);
    // в 10 px от линии — мимо: радиус ластика 2 px
    await board.drag([{ x: 400, y: 310 }, { x: 600, y: 310 }]);
    expect(await board.count()).toBe(1);
    await board.drag([{ x: 500, y: 290 }, { x: 500, y: 310 }]);
    expect(await board.count()).toBe(0);
    // у ластика для пера и маркера курсор по-прежнему — кружок на холсте
    await board.tool('x');
    await expect(board.canvas).toHaveCSS('cursor', 'none');
    await page.keyboard.press('Control+z');
    expect(await board.count()).toBe(1);
  });

  test('объектный ластик стирает только перо и маркер, остальное не трогает', async ({ board, page }) => {
    await board.drag([{ x: 300, y: 300 }, { x: 700, y: 300 }]); // перо
    await board.tool('m');
    await board.drag([{ x: 300, y: 340 }, { x: 700, y: 340 }]); // маркер
    await board.rect(450, 380, 550, 440);
    await board.tool('t');
    await board.click({ x: 400, y: 500 });
    await page.keyboard.type('текст');
    await page.keyboard.press('Enter');
    await board.tool('e');
    // сверху вниз — через обе линии, прямоугольник и текст
    await board.drag([{ x: 500, y: 250 }, { x: 500, y: 520 }], { steps: 1 });
    const left = (await board.elements()).map(e => e.type).sort();
    expect(left).toEqual(['shape', 'text']);
    await page.keyboard.press('Control+z');
    expect(await board.count()).toBe(4);
  });

  test('ластик для пера и маркера: спокойная рука - маленький, быстрая - крупный', async ({ board, page }) => {
    await board.drag([{ x: 300, y: 300 }, { x: 700, y: 300 }]);
    await board.tool('x');
    // медленно: кружок в 14 px от линии её не задевает
    const a = await board.screen({ x: 400, y: 314 });
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(a.x + i * 6, a.y);
      await page.waitForTimeout(40);
    }
    await page.mouse.up();
    expect((await board.elements()).filter(e => e.type === 'stroke')).toHaveLength(1);
    // быстро, «трясём» рукой вдоль линии: ластик разрастается и линию задевает
    await page.mouse.move(a.x - 100, a.y);
    await page.mouse.down();
    for (let pass = 0; pass < 4; pass++) {
      await page.mouse.move(a.x + (pass % 2 ? -100 : 300), a.y, { steps: 8 }); // ≈ 50 px за кадр, несколько тысяч px/с
    }
    await page.mouse.up();
    // кружок в 14 px от линии при тряске её стёр: линия цела уже не была
    expect(await board.count('stroke')).not.toBe(1);
  });

  test('ластик для пера и маркера разрезает линию и не трогает фигуры', async ({ board, page }) => {
    await board.drag([{ x: 300, y: 300 }, { x: 700, y: 300 }]); // перо
    await board.tool('m');
    await board.drag([{ x: 300, y: 500 }, { x: 700, y: 500 }]); // маркер
    await board.rect(450, 380, 550, 440);
    const [orig] = (await board.elements()).filter(e => e.type === 'stroke') as any[];
    const xs: number[] = orig.pts.map((p: { x: number }) => p.x);
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    await board.tool('x');
    // одно вертикальное движение через обе линии и через прямоугольник
    await board.drag([{ x: 500, y: 250 }, { x: 500, y: 550 }], { steps: 1 });
    const els = await board.elements();
    expect(els.filter(e => e.type === 'stroke')).toHaveLength(4);
    expect(els.filter(e => e.type === 'shape')).toHaveLength(1);
    // у линии пера стёрта только середина под ластиком (его размер зависит от скорости руки), концы на месте
    const pen = els.filter(e => e.type === 'stroke' && (e as any).tool === 'pen') as any[];
    const ends = pen.map(e => [e.pts[0].x, e.pts[e.pts.length - 1].x].sort((a, b) => a - b));
    expect(ends.some(([a, b]) => a === x0 && b > 430 && b < 500)).toBe(true);
    expect(ends.some(([a, b]) => a > 500 && a < 570 && b === x1)).toBe(true);
    // стирание — одно действие истории
    await page.keyboard.press('Control+z');
    expect(await board.count('stroke')).toBe(2);
  });
});

test.describe('текст и липкие стикеры', () => {
  test('текст: ввод, Enter - сохранить; Shift+Enter - новая строка', async ({ board, page }) => {
    await board.tool('t');
    await board.click({ x: 400, y: 300 });
    const ta = page.locator('#overlay [contenteditable].inplace-edit');
    await expect(ta).toBeFocused();
    const click = await board.screen({ x: 400, y: 300 });
    const editor = (await ta.boundingBox())!;
    expect(editor.y - click.y).toBeCloseTo(-15, 0);
    await ta.pressSequentially('Пусть x = 2');
    await ta.press('Shift+Enter');
    await ta.pressSequentially('тогда y = 4   ');
    await ta.press('Enter');
    await expect(ta).toHaveCount(0);
    const [t] = await board.elements();
    expect(t).toMatchObject({ type: 'text', x: 400, y: 285, text: 'Пусть x = 2\nтогда y = 4', size: 24, color: '#1f2329' });
  });

  test('Esc и пустой текст ничего не создают', async ({ board, page }) => {
    await board.tool('t');
    await board.click({ x: 400, y: 300 });
    await page.keyboard.type('черновик');
    await page.keyboard.press('Escape');
    await board.click({ x: 400, y: 500 });
    await page.keyboard.press('Enter');
    expect(await board.count()).toBe(0);
  });

  test('один клик по тексту открывает редактор и позволяет сразу писать', async ({ board, page }) => {
    await board.tool('t');
    await board.click({ x: 400, y: 300 });
    await page.keyboard.type('abc');
    await page.keyboard.press('Enter');
    await board.click({ x: 410, y: 297 });
    const editor = page.locator('[contenteditable].inplace-edit');
    await expect(editor).toBeFocused();
    await page.keyboard.type('def');
    await page.keyboard.press('Enter');
    expect((await board.elements())[0].text).toBe('abcdef');
  });

  test('двойной клик редактирует текст, очистка - удаляет', async ({ board, page }) => {
    await board.tool('t');
    await board.click({ x: 400, y: 300 });
    await page.keyboard.type('abc');
    await page.keyboard.press('Enter');
    await board.tool('v');
    await board.dblclick({ x: 410, y: 297 });
    const ta = page.locator('[contenteditable].inplace-edit');
    await expect(ta).toHaveText('abc');
    await ta.fill('abcdef');
    await ta.press('Enter');
    expect((await board.elements())[0].text).toBe('abcdef');

    await board.dblclick({ x: 410, y: 297 });
    await page.locator('[contenteditable].inplace-edit').fill('');
    await page.keyboard.press('Enter');
    expect(await board.count()).toBe(0);
    await page.keyboard.press('Control+z');
    expect((await board.elements())[0].text).toBe('abcdef');
  });

  test('текст фиксируется при потере фокуса', async ({ board, page }) => {
    await board.tool('t');
    await board.click({ x: 400, y: 300 });
    await page.keyboard.type('blur');
    await page.locator('#page-name').click();
    expect((await board.elements())[0]?.text).toBe('blur');
  });

  test('липкий стикер: взять из стопки, поставить и написать прямо на листе', async ({ board, page }) => {
    await board.tool('n');
    const panel = page.locator('.ctx-panel[data-kind="stikyNote"]');
    await expect(panel).toBeVisible();
    const handle = panel.locator('.panel-grip');
    if (await handle.evaluate(el => el.classList.contains('shows-title'))) await handle.click();
    const grip = (await handle.boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x + 640, grip.y + 180, { steps: 8 });
    await page.mouse.up();
    await expect(panel).toHaveClass(/detached/);
    await board.tool('v');
    const stack = panel.getByRole('button', { name: 'Голубой' });
    await stack.click();
    await expect(stack).not.toHaveAttribute('aria-pressed');
    const ghost = page.locator('.stiky-note-ghost');
    await expect(ghost).toBeVisible();
    expect(await board.count()).toBe(0);
    await board.move({ x: 500, y: 400 });
    const preview = (await ghost.boundingBox())!;
    const center = await board.screen({ x: 500, y: 400 });
    expect(preview).toEqual({ x: center.x - 108, y: center.y - 84, width: 216, height: 168 });
    await board.click({ x: 500, y: 400 });
    await expect(ghost).toHaveCount(0);
    expect((await board.state()).tool).toBe('select');
    const notes = await board.elements();
    expect(notes).toHaveLength(1);
    expect(notes[0].type).toBe('stikyNote');
    expect((await board.state()).selection).toEqual([notes[0].id]);
    const editor = page.locator('[contenteditable].inplace-edit.stikyNote');
    await expect(editor).toBeFocused();
    await expect(editor).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(editor).toHaveCSS('box-shadow', 'none');
    await page.keyboard.type('Домашка: №5');
    await page.keyboard.press('Enter');
    const [n] = await board.elements();
    expect(n).toMatchObject({ type: 'stikyNote', text: 'Домашка: №5', color: '#a9def9', w: 216, h: 168, x: 500 - 108, y: 400 - 84 });
  });

  test('Esc убирает превью взятого липкого стикера', async ({ board, page }) => {
    await board.tool('n');
    await page.getByRole('button', { name: 'Розовый' }).click();
    const ghost = page.locator('.stiky-note-ghost');
    await expect(ghost).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(ghost).toHaveCount(0);
    await board.click({ x: 500, y: 400 });
    expect(await board.count()).toBe(0);
    await expect(page.locator('[contenteditable].inplace-edit.stikyNote')).toHaveCount(0);
  });

  test('двойной клик по липкому стикеру - редактирование', async ({ board, page }) => {
    await board.tool('n');
    await board.click({ x: 500, y: 400 });
    await page.keyboard.type('1');
    await page.keyboard.press('Enter');
    await board.dblclick({ x: 500, y: 400 });
    const ta = page.locator('[contenteditable].inplace-edit.stikyNote');
    await expect(ta).toHaveText('1');
    await ta.fill('2');
    await ta.press('Enter');
    expect((await board.elements())[0].text).toBe('2');
  });
});

test.describe('стереометрия', () => {
  test('клик телом создаёт его стандартного размера и выделяет', async ({ board, page }) => {
    await board.groupTool('solids', 'cube');
    await board.click({ x: 600, y: 450 });
    const [c] = await board.elements();
    expect(c).toMatchObject({ type: 'solid', solid: 'cube' });
    expect(c.w).toBe(c.h);
    const s = await board.state();
    expect(s.tool).toBe('select');
    expect(s.selection).toEqual([c.id]);
    await expect(page.locator('#btn-solids')).toHaveAttribute('data-shape', 'cube');
  });

  for (const kind of ['box', 'prism', 'pyramid', 'truncPyramid', 'cylinder', 'cone', 'truncCone', 'sphere']) {
    test(`протягивание: ${kind}`, async ({ board }) => {
      await board.groupTool('solids', kind);
      await board.drag([{ x: 400, y: 250 }, { x: 650, y: 550 }]);
      const [el] = await board.elements();
      expect(el).toMatchObject({ type: 'solid', solid: kind });
      expect(el.w).toBeGreaterThan(100);
    });
  }

  test('число сторон основания призмы в быстром меню', async ({ board, page }) => {
    await board.groupTool('solids', 'prism');
    await board.click({ x: 600, y: 450 });
    const sides = page.locator('#quick-menu .qm-sides');
    await expect(sides.locator('.qm-sides-val')).toHaveText('n = 3');
    await expect(sides.locator('button').first()).toBeDisabled();
    await sides.locator('button').last().click();
    await expect(sides.locator('.qm-sides-val')).toHaveText('n = 4');
    for (let i = 0; i < 4; i++) await sides.locator('button').last().click();
    await expect(sides.locator('.qm-sides-val')).toHaveText('n = 8');
    await expect(sides.locator('button').last()).toBeDisabled();
    expect((await board.elements())[0].n).toBe(8);
    await sides.locator('button').first().click();
    expect((await board.elements())[0].n).toBe(7);
  });

  test('ручка ребра куба меняет размер', async ({ board }) => {
    await board.groupTool('solids', 'cube');
    await board.click({ x: 600, y: 450 });
    const [c] = await board.elements();
    // ручка 'a' — в точке (x + w, y - w)
    await board.drag([{ x: c.x + c.w, y: c.y - c.w }, { x: c.x + c.w + 40, y: c.y - c.w - 40 }]);
    const [c2] = await board.elements();
    expect(c2.w).toBeCloseTo(c.w + 40, 0);
    expect(c2.h).toBe(c2.w);
  });
});

test.describe('указка', () => {
  test('выбор инструмента на панели и клавишей снимает выделение', async ({ board, page }) => {
    await board.rect(400, 300, 500, 400);
    await board.tool('v');
    await board.click({ x: 450, y: 350 });
    expect((await board.state()).selection).toHaveLength(1);
    await page.locator('#btn-draw').click();
    expect((await board.state()).selection).toHaveLength(0);
    await board.tool('v');
    await board.click({ x: 450, y: 350 });
    expect((await board.state()).selection).toHaveLength(1);
    await board.groupTool('pointer', 'laser');
    expect((await board.state()).selection).toHaveLength(0);
  });

  test('лазер: красный по умолчанию, цвет меняется, а след рисуется только при нажатии', async ({ board, page }) => {
    await board.groupTool('pointer', 'laser');
    expect((await board.state()).style.color).toBe('#ff2d2d');
    await page.locator('#toolbar [data-ctx="style"]').click();
    await expect(page.locator('.ctx-panel[data-kind="style"] .ctx-width')).toHaveCount(0); // толщины у указки нет
    await page.locator('.ctx-panel[data-kind="style"] .ctx-swatches:not(.custom) .ctx-swatch').nth(3).click();
    const color = (await board.state()).style.color;
    expect(color).not.toBe('#ff2d2d');
    // остальные инструменты цвет указки не получили
    await board.tool('r');
    expect((await board.state()).style.color).not.toBe(color);
    await board.groupTool('pointer', 'laser');
    expect((await board.state()).style.color).toBe(color);
  });

  test('лазер, исчезающий маркер и подсветка не меняют доску', async ({ board }) => {
    const r = await board.rect(400, 300, 500, 400);
    await board.groupTool('pointer', 'laser');
    // без нажатия следа нет — только голова под курсором
    await board.move({ x: 300, y: 300 });
    await board.move({ x: 700, y: 500 }, 10);
    expect((await board.state()).laserPts).toBe(0);
    await board.drag([{ x: 300, y: 300 }, { x: 700, y: 500 }], { steps: 10 });
    expect((await board.state()).laserPts).toBeGreaterThan(3);

    await board.groupTool('pointer', 'fadePen');
    await board.drag([{ x: 300, y: 600 }, { x: 700, y: 650 }]);
    expect((await board.state()).fadeStrokes).toBeGreaterThan(0);

    await board.groupTool('pointer', 'flash');
    await board.click({ x: 450, y: 350 });
    expect((await board.state()).flashes).toBe(1);
    await board.drag([{ x: 350, y: 250 }, { x: 550, y: 450 }]); // рамкой
    expect((await board.state()).flashes).toBeGreaterThanOrEqual(1);

    expect(await board.count()).toBe(1);
    // выбор инструмента указки снимает выделение (a7acadb), и сама указка его не меняет
    expect((await board.state()).selection).toEqual([]);
    expect((await board.elements())[0].id).toBe(r.id);
    // след гаснет сам
    await expect.poll(async () => (await board.state()).fadeStrokes, { timeout: 3000 }).toBe(0);
  });

  test('маркер сохраняет все штрихи до двух секунд после последнего отрыва', async ({ board, page }) => {
    await page.keyboard.press('Control+Comma');
    await page.locator('.sd-general').getByRole('tab', { name: 'Выкл' }).click();
    await page.keyboard.press('Escape');
    expect((await board.state()).settings.animationMode).toBe('off');
    await board.groupTool('pointer', 'fadePen');
    const time = new Date();
    await page.clock.install({ time });
    await page.clock.pauseAt(new Date(time.getTime() + 1000));

    await board.drag([{ x: 300, y: 400 }, { x: 400, y: 420 }]);
    await page.clock.runFor(1500);
    expect((await board.state()).fadeStrokes).toBe(1);

    await board.move({ x: 450, y: 440 });
    await page.mouse.down();
    await board.move({ x: 550, y: 460 });
    await page.clock.runFor(3000);
    expect((await board.state()).fadeStrokes).toBe(2);

    await page.mouse.up();
    await page.clock.runFor(1999);
    expect((await board.state()).fadeStrokes).toBe(2);
    await page.clock.runFor(20);
    expect((await board.state()).fadeStrokes).toBe(0);
  });
});
