import { byTip, expect, test } from './fixtures';

test.describe('единый объект линии и стрелки', () => {
  test('линия и стрелка создают один shape line и различаются наконечником', async ({ board }) => {
    await board.groupTool('shapes', 'line');
    await board.drag([
      { x: 360, y: 260 },
      { x: 520, y: 260 },
    ]);
    await board.groupTool('shapes', 'arrow');
    await board.drag([
      { x: 360, y: 340 },
      { x: 520, y: 340 },
    ]);
    const [line, arrow] = await board.elements();
    expect(line).toMatchObject({ type: 'shape', shape: 'line', x: 360, y: 260, w: 160, h: 0 });
    expect(line.endCap).toBeUndefined();
    expect(arrow).toMatchObject({ type: 'shape', shape: 'line', endCap: 'arrow', x: 360, y: 340, w: 160, h: 0 });
  });

  test('старый проект с shape arrow открывается без ошибок и нормализуется', async ({ board, page }) => {
    await page.addInitScript(() => {
      if (localStorage.getItem('doska.p.legacy-proj')) return;
      const legacy = {
        id: 'legacy-proj',
        name: 'Старый проект',
        createdAt: 1,
        updatedAt: 1,
        pages: [
          {
            id: 'pg-legacy',
            name: 'Лист 1',
            grid: 'none',
            elements: [
              {
                id: 'old-arrow',
                type: 'shape',
                shape: 'arrow',
                x: 200,
                y: 200,
                w: 140,
                h: 40,
                color: '#1f2329',
                width: 4,
              },
            ],
          },
        ],
      };
      localStorage.setItem('doska.p.legacy-proj', JSON.stringify(legacy));
      localStorage.setItem(
        'doska.projects',
        JSON.stringify([{ id: 'legacy-proj', name: 'Старый проект', createdAt: 1, updatedAt: 1, pageCount: 1 }]),
      );
      localStorage.setItem('doska.last', JSON.stringify({ pid: 'legacy-proj', pageId: 'pg-legacy' }));
    });
    await page.goto('/');
    await board.ready();
    expect((await board.elements())[0]).toMatchObject({
      id: 'old-arrow',
      type: 'shape',
      shape: 'line',
      endCap: 'arrow',
    });
  });

  test('сегментация прямой/ломаной и плавной кривой: вставка, перенос, удаление и один шаг Undo', async ({
    board,
    page,
  }) => {
    await board.tool('l');
    await board.drag([
      { x: 320, y: 300 },
      { x: 560, y: 300 },
    ]);
    // Точка вставки на середине сегмента (440, 300) добавляет промежуточный узел.
    await board.drag([
      { x: 440, y: 300 },
      { x: 440, y: 220 },
    ]);
    let el = (await board.elements())[0];
    expect(el.pts).toHaveLength(1);
    expect(el.pts[0]).toMatchObject({ x: 120, y: -80 });

    // Один шаг Undo полностью отменяет вставку и перенос узла.
    await page.keyboard.press('Control+z');
    el = (await board.elements())[0];
    expect(el.pts).toBeUndefined();
    await page.keyboard.press('Control+y');
    el = (await board.elements())[0];
    expect(el.pts).toHaveLength(1);

    // Двойной клик по промежуточному узлу удаляет его, а начало не удаляется.
    await board.dblclick({ x: 440, y: 220 });
    el = (await board.elements())[0];
    expect(el.pts).toBeUndefined();
    await board.dblclick({ x: 320, y: 300 });
    el = (await board.elements())[0];
    expect(el).toMatchObject({ x: 320, y: 300, w: 240, h: 0 });
  });

  test('Палитра: тип изгиба, тип линии, ортогональные пилюли и сохранение стиля инструмента', async ({
    board,
    page,
  }) => {
    await board.tool('l');
    await board.drag([
      { x: 300, y: 260 },
      { x: 540, y: 400 },
    ]);

    await byTip(board.quickMenu, 'Палитра').click();
    const stylePanel = page.locator('.ctx-panel[data-kind="style"]');
    await expect(stylePanel).toBeVisible();
    await expect(stylePanel.locator('.panel-grip span')).toHaveText('Палитра');
    const tooltip = page.locator('#tooltip');
    for (const control of [
      stylePanel.locator('.ctx-width [role="slider"]'),
      stylePanel.locator('[data-line-group="curve"] [role="radio"]').first(),
      stylePanel.locator('[data-line-group="dash"] [role="radio"]').first(),
    ]) {
      const label = (await control.getAttribute('aria-label'))!;
      await control.hover();
      await expect(tooltip).toBeVisible();
      await expect(tooltip).toContainText(label);
      await expect(tooltip).toHaveAttribute('data-side', 'right');
    }
    await stylePanel.getByRole('radio', { name: 'Ступенчатая (ортогональная)' }).click();
    await stylePanel.getByRole('radio', { name: 'Штриховая' }).click();

    let el = (await board.elements())[0];
    expect(el).toMatchObject({ lineCurve: 'ortho', lineDash: 'dashed' });

    // Двигаем среднюю вертикальную пилюлю ортогональной линии (x = 420, y = 330).
    await board.drag([
      { x: 420, y: 330 },
      { x: 480, y: 330 },
    ]);
    el = (await board.elements())[0];
    expect(el.pts).toBeTruthy();
    expect(el.pts[0].x).toBeCloseTo(180, 0);

    // Undo возвращает форму до сдвига пилюли.
    await page.keyboard.press('Control+z');
    el = (await board.elements())[0];
    expect(el.pts).toBeUndefined();

    // Стиль запомнен для новых линий и сохраняется после перезагрузки.
    await page.reload();
    await board.ready();
    await board.tool('l');
    await board.drag([
      { x: 300, y: 480 },
      { x: 500, y: 540 },
    ]);
    const lines = await board.elements();
    expect(lines[lines.length - 1]).toMatchObject({ lineCurve: 'ortho', lineDash: 'dashed' });
  });

  test('быстрое меню: горизонтальное меню 5 наконечников над меню по центру обмена без перетаскивания и переоткрытия', async ({
    board,
    page,
  }) => {
    await board.tool('a');
    await board.drag([
      { x: 240, y: 280 },
      { x: 440, y: 280 },
    ]);
    const startBtn = byTip(board.quickMenu, 'Наконечник начала');
    const swapBtn = byTip(board.quickMenu, 'Поменять местами');
    const endBtn = byTip(board.quickMenu, 'Наконечник конца');
    await expect(startBtn).toBeVisible();
    await expect(swapBtn).toBeVisible();
    await expect(endBtn).toBeVisible();

    await startBtn.click();
    const capPanel = page.locator('#line-cap-panel');
    await expect(capPanel).toBeVisible();
    await expect(capPanel).toHaveAttribute('data-cap-side', 'start');
    await expect(capPanel).toHaveAttribute('aria-label', 'Наконечник начала');
    await expect(startBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(endBtn).toHaveAttribute('aria-expanded', 'false');

    // Нет ручки перетаскивания и кнопки «...», ровно 5 пунктов в одну горизонтальную строку.
    await expect(capPanel.locator('.panel-grip-bar, .panel-grip')).toHaveCount(0);
    const items = capPanel.getByRole('menuitemradio');
    await expect(items).toHaveCount(5);
    await expect(capPanel.locator('button', { hasText: '...' })).toHaveCount(0);
    await expect(capPanel).toHaveCSS('flex-direction', 'row');
    await expect.poll(() => capPanel.evaluate((el) => el.classList.contains('mm-morph'))).toBe(false);

    const [startBox, qmBox, swapBox, itemBoxes] = await Promise.all([
      capPanel.boundingBox(),
      board.quickMenu.boundingBox(),
      swapBtn.boundingBox(),
      items.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().y)),
    ]);
    expect(startBox).toBeTruthy();
    expect(qmBox).toBeTruthy();
    expect(swapBox).toBeTruthy();
    // Все 5 кнопок лежат в одной горизонтальной линии.
    for (const y of itemBoxes) expect(Math.abs(y - itemBoxes[0])).toBeLessThanOrEqual(1);
    // Подменю расположено НАД быстрым меню.
    expect(startBox!.y + startBox!.height).toBeLessThanOrEqual(qmBox!.y);
    // Выровнено посередине по кнопке «Поменять местами».
    expect(Math.abs(startBox!.x + startBox!.width / 2 - (swapBox!.x + swapBox!.width / 2))).toBeLessThanOrEqual(2);

    // Переключение между «начало» и «конец» не закрывает, не переоткрывает и не сдвигает панель.
    await page.evaluate(() => {
      const panel = document.getElementById('line-cap-panel');
      (window as unknown as { __capPanelNode?: Element | null; __capPanelRemoved?: boolean }).__capPanelNode = panel;
      (window as unknown as { __capPanelRemoved?: boolean }).__capPanelRemoved = false;
      const obs = new MutationObserver(() => {
        if (!document.getElementById('line-cap-panel') || document.getElementById('line-cap-panel') !== panel) {
          (window as unknown as { __capPanelRemoved?: boolean }).__capPanelRemoved = true;
        }
      });
      obs.observe(document.getElementById('ctx-layer')!, { childList: true });
      (window as unknown as { __capPanelObs?: MutationObserver }).__capPanelObs = obs;
    });

    await endBtn.click();
    await expect(capPanel).toHaveAttribute('data-cap-side', 'end');
    await expect(capPanel).toHaveAttribute('aria-label', 'Наконечник конца');
    await expect(startBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(endBtn).toHaveAttribute('aria-expanded', 'true');
    const switchState = await page.evaluate(() => {
      const w = window as unknown as {
        __capPanelNode?: Element | null;
        __capPanelRemoved?: boolean;
        __capPanelObs?: MutationObserver;
      };
      const cur = document.getElementById('line-cap-panel');
      const result = {
        sameNode: cur === w.__capPanelNode,
        removed: !!w.__capPanelRemoved,
        morphing: !!cur?.classList.contains('mm-morph'),
        closing: !!cur?.classList.contains('mm-closing'),
      };
      w.__capPanelObs?.disconnect();
      return result;
    });
    expect(switchState).toEqual({ sameNode: true, removed: false, morphing: false, closing: false });
    const endBox = await capPanel.boundingBox();
    expect(endBox).toEqual(startBox);

    // Выбор наконечника после переключения применяется именно к концу.
    await capPanel.getByRole('menuitemradio', { name: 'Закрашенный треугольник' }).click();
    const afterEnd = (await board.elements())[0];
    expect(afterEnd.startCap).toBeUndefined();
    expect(afterEnd.endCap).toBe('triangle');

    // Ставим наконечник начала через то же меню и проверяем обмен местами + Undo.
    await startBtn.click();
    await expect(capPanel).toHaveAttribute('data-cap-side', 'start');
    await capPanel.getByRole('menuitemradio', { name: 'Открытая стрелка' }).click();
    expect((await board.elements())[0]).toMatchObject({ startCap: 'arrow', endCap: 'triangle' });

    await swapBtn.click();
    expect((await board.elements())[0]).toMatchObject({
      startCap: 'triangle',
      endCap: 'arrow',
      x: 240,
      y: 280,
      w: 200,
      h: 0,
    });
    await page.keyboard.press('Control+z');
    expect((await board.elements())[0]).toMatchObject({ startCap: 'arrow', endCap: 'triangle' });

    // У верхнего края меню наконечников не перекрывает topbar и панель инструментов.
    await board.tool('a');
    await board.drag([
      { x: 180, y: 120 },
      { x: 380, y: 120 },
    ]);
    await startBtn.click();
    await expect(capPanel).toBeVisible();
    const [panelBox, topbarBox, toolbarBox] = await Promise.all([
      capPanel.boundingBox(),
      page.locator('#topbar').boundingBox(),
      page.locator('#toolbar').boundingBox(),
    ]);
    expect(panelBox).toBeTruthy();
    if (panelBox && topbarBox) expect(panelBox.y).toBeGreaterThanOrEqual(topbarBox.y + topbarBox.height);
    if (panelBox && toolbarBox) expect(panelBox.x).toBeGreaterThanOrEqual(toolbarBox.x + toolbarBox.width);
  });

  test('полупрозрачная стрелка с любым наконечником не даёт более тёмного пятна на стыке', async ({ board, page }) => {
    await page.addInitScript(() => {
      if (localStorage.getItem('doska.p.alpha-test')) return;
      const caps = ['arrow', 'stealth', 'sharp', 'triangle'];
      const pageData = {
        id: 'alpha-test',
        name: 'Прозрачность',
        createdAt: 1,
        updatedAt: 1,
        pages: [
          {
            id: 'pg-alpha',
            name: 'Лист 1',
            grid: 'none',
            backgroundColor: '#ffffff',
            elements: caps.map((endCap, idx) => ({
              id: `semi-${endCap}`,
              type: 'shape',
              shape: 'line',
              x: 200,
              y: 160 + idx * 80,
              w: 220,
              h: 0,
              color: '#000000',
              width: 8,
              opacity: 0.4,
              endCap,
            })),
          },
        ],
      };
      localStorage.setItem('doska.p.alpha-test', JSON.stringify(pageData));
      localStorage.setItem(
        'doska.projects',
        JSON.stringify([{ id: 'alpha-test', name: 'Прозрачность', createdAt: 1, updatedAt: 1, pageCount: 1 }]),
      );
      localStorage.setItem('doska.last', JSON.stringify({ pid: 'alpha-test', pageId: 'pg-alpha' }));
    });
    await page.goto('/');
    await board.ready();
    await board.settled();
    expect(await board.elements()).toHaveLength(4);

    const results = await page.evaluate(() => {
      const canvas = document.getElementById('board') as HTMLCanvasElement;
      const ctx = canvas.getContext('2d')!;
      const rect = canvas.getBoundingClientRect();
      const dpr = canvas.width / rect.width;
      const readMin = (x0: number, x1: number, y: number) => {
        let min = 255;
        for (let x = x0; x <= x1; x++) {
          const px = ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data;
          if (px[0] < min) min = px[0];
        }
        return min;
      };
      return ['arrow', 'stealth', 'sharp', 'triangle'].map((cap, idx) => {
        const y = 160 + idx * 80;
        // Для чёрной линии opacity 0.4 на белом фоне яркость около 153; наложение даёт ~92.
        return { cap, shaft: readMin(240, 320, y), junction: readMin(375, 420, y) };
      });
    });

    for (const r of results) {
      expect(r.shaft, `${r.cap}: древко видно`).toBeGreaterThan(130);
      expect(r.shaft, `${r.cap}: древко не белый фон`).toBeLessThan(180);
      expect(Math.abs(r.junction - r.shaft), `${r.cap}: стык без затемнения`).toBeLessThanOrEqual(8);
    }
  });
});
