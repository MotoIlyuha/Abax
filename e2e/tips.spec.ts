import { expect, test } from './fixtures';
import { devices } from '@playwright/test';

test('повторная загрузка скрипта не дублирует интерфейс доски', async ({ page }) => {
  const entry = await page.locator('script[type="module"][src]').evaluate((script: HTMLScriptElement) => script.src);
  const secondEntry = new URL(entry);
  secondEntry.searchParams.set('duplicate', '1');
  await page.addScriptTag({ url: secondEntry.href, type: 'module' });

  await expect(page.locator('#btn-tier')).toHaveCount(1);
  await expect(page.locator('#tips-panel .tips-heading button')).toHaveCount(1);
  await expect(page.locator('#tips-panel .tips-actions button')).toHaveCount(2);
});

test('при увеличении панели временная полоса прокрутки не появляется', async ({ page }) => {
  const panel = page.locator('#tips-panel');
  await panel.getByRole('button', { name: /Исчезающий маркер$/ }).click();
  await panel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished.catch(() => {}))));
  const during = await panel.evaluate(el => {
    const nav = el.querySelector<HTMLElement>('.tips-navigation')!;
    const before = nav.getBoundingClientRect().top;
    const dot = Array.from(el.querySelectorAll<HTMLButtonElement>('.tips-dot'))
      .find(button => button.getAttribute('aria-label')?.endsWith('Лазерная указка'))!;
    dot.click();
    const card = el.querySelector<HTMLElement>('.tips-current')!;
    const animations = el.getAnimations({ subtree: true }).filter(animation => animation.effect instanceof KeyframeEffect
      && [el, nav, card, el.querySelector('.tips-actions')].includes(animation.effect.target as Element));
    animations.forEach(animation => { animation.pause(); animation.currentTime = 120; });
    const clip = getComputedStyle(card).clipPath;
    return { overflow: getComputedStyle(el).overflowY, animations: animations.length, before, middle: nav.getBoundingClientRect().top, clip };
  });
  expect(during.overflow).toBe('hidden');
  expect(during.animations).toBe(4);
  expect(during.clip).toMatch(/^inset\(0px 0px [1-9]/);
  expect(during.middle).toBeCloseTo(during.before, 0);
  await panel.evaluate(el => el.getAnimations({ subtree: true }).forEach(animation => animation.finish()));
  expect((await panel.locator('.tips-navigation').boundingBox())!.y).toBeCloseTo(during.before, 0);
  await expect(panel).toHaveCSS('overflow-y', 'auto');
});

test.describe('советы после Cookie', () => {
  test.use({ analyticsPrompt: true });

  test('появляются после закрытия баннера, переключаются и включают инструмент', async ({ page, board }) => {
    const cookies = page.locator('#analytics-banner');
    const panel = page.locator('#tips-panel');
    const visibleTip = panel.locator('.tips-current');
    await expect(cookies).toBeVisible();
    await expect(panel).toBeHidden();
    await cookies.getByRole('button', { name: 'Отклонить' }).click();
    await expect(cookies).toHaveCount(0);
    await expect(panel.getByRole('status')).toHaveText(/^\d+ \/ \d+$/);
    const viewShadow = await page.locator('#bottombar .view-group').evaluate(el => getComputedStyle(el).boxShadow);
    await expect(panel).toHaveCSS('box-shadow', viewShadow);
    const laser = panel.getByRole('button', { name: /Лазерная указка$/ });
    await laser.click();
    await expect(visibleTip).toHaveAttribute('data-tip-id', 'laser');
    await panel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished.catch(() => {}))));
    const title = await panel.getByRole('heading', { name: 'Лазерная указка' }).boundingBox();
    const dismiss = await panel.getByRole('button', { name: 'Скрыть советы до конца сеанса' }).boundingBox();
    const tryButton = panel.getByRole('button', { name: 'Попробовать' });
    const tryBounds = await tryButton.boundingBox();
    const catalog = panel.getByRole('button', { name: 'Все советы' });
    const catalogBounds = await catalog.boundingBox();
    const pagination = await panel.getByRole('navigation', { name: 'Листать советы' }).boundingBox();
    expect(title!.y + title!.height / 2).toBeCloseTo(dismiss!.y + dismiss!.height / 2, 0);
    expect(tryBounds!.y).toBeCloseTo(catalogBounds!.y, 0);
    expect(tryBounds!.y).toBeGreaterThanOrEqual(pagination!.y + pagination!.height);
    const video = visibleTip.locator('video');
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
    await visibleTip.getByRole('button', { name: 'Пауза' }).click();
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(true);
    await panel.getByRole('button', { name: 'Следующий совет' }).click();
    await expect(visibleTip).not.toHaveAttribute('data-tip-id', 'laser');
    await panel.getByRole('button', { name: 'Предыдущий совет' }).click();
    await expect(laser).toHaveAttribute('aria-current', 'true');
    await panel.getByRole('button', { name: 'Следующий совет' }).click();
    await laser.click();
    await expect(visibleTip).toHaveAttribute('data-tip-id', 'laser');
    await tryButton.click();
    await expect.poll(async () => (await board.state()).tool).toBe('laser');
    const studied = panel.getByRole('button', { name: 'Теперь я знаю' });
    await expect(studied).toBeVisible();
    await expect(visibleTip).toHaveAttribute('data-tip-id', 'laser');
    await expect(laser).toHaveAttribute('aria-current', 'true');
    await studied.click();
    await expect(laser).toHaveCount(0);
    await expect(visibleTip).not.toHaveAttribute('data-tip-id', 'laser');
    await catalog.click();
    const catalogTip = page.locator('#settings-dialog [data-tip-id="laser"]');
    await expect(catalogTip).toHaveClass(/\bis-studied\b/);
    await expect(catalogTip.getByText('Изучено')).toBeVisible();
    await page.reload();
    await board.ready();
    await expect(panel).toBeVisible();
    await expect(laser).toHaveCount(0);
  });
});

test('совет «Показать всё» указывает на кнопку масштаба', async ({ page, board }) => {
  await board.rect(200, 200, 320, 300);
  const panel = page.locator('#tips-panel');
  await panel.getByRole('button', { name: /^Совет \d+: Показать всё$/ }).click();
  const copy = panel.locator('.tips-current p');
  await expect(copy).toContainText('сразу справа от');
  await expect(copy.locator('strong', { hasText: 'Показать всё' }).locator('svg')).toBeVisible();
  await expect(copy.locator('[aria-label="Увеличить масштаб"] svg')).toBeVisible();
  await expect(copy).not.toContainText(/[«»]/);
  await expect(panel.getByRole('button', { name: 'Попробовать' })).toBeHidden();
  await expect(panel.getByRole('button', { name: 'Теперь я знаю' })).toBeVisible();
  await expect(page.locator('#bottombar').getByRole('button', { name: 'Показать всё', exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Все советы' }).click();
  const catalogTip = page.locator('#settings-dialog [data-tip-id="fit"]');
  await expect(catalogTip).toContainText('Масштаб, вид и взаимодействия');
  await expect(catalogTip.getByRole('button', { name: 'Попробовать' })).toHaveCount(0);
});

test('совет о серии появляется при первом выборе фигуры и запоминается как изученный', async ({ page, board }) => {
  const panel = page.locator('#tips-panel');
  const card = panel.locator('.tips-current');
  const tip = panel.getByRole('button', { name: /Рисовать серию$/ });
  const shapes = page.locator('#btn-shapes');
  await expect(tip).toHaveCount(0);

  await shapes.click();
  await expect(card).toHaveAttribute('data-tip-id', 'draw-series');
  await expect(card).toContainText('примерно полсекунды');
  await expect(card).toContainText('выберите другой инструмент');
  await expect(panel.getByRole('button', { name: 'Попробовать' })).toHaveCount(0);

  const ellipse = page.locator('.ctx-panel [data-shape="ellipse"]');
  for (const [button, name] of [[shapes, 'Прямоугольник'], [ellipse, 'Эллипс']] as const) {
    const tooltip = await button.evaluate(el => el.getAttribute('title') ?? el.getAttribute('data-tip'));
    expect(tooltip).toContain(name);
    expect(tooltip).not.toContain('Удерживайте');
  }
  await panel.getByRole('button', { name: 'Следующий совет' }).click();
  await ellipse.click();
  await expect.poll(async () => (await board.state()).tool).toBe('ellipse');
  await expect(card).not.toHaveAttribute('data-tip-id', 'draw-series');

  await tip.click();
  await panel.getByRole('button', { name: 'Теперь я знаю' }).click();
  await expect(tip).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('abax.tip-studied.draw-series'))).toBe('1');
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await board.ready();
  await shapes.click();
  await expect(card).not.toHaveAttribute('data-tip-id', 'draw-series');
});

test('советы о дублировании с Alt и переносе между страницами воспроизводят видео', async ({ page, board }) => {
  const panel = page.locator('#tips-panel');
  await expect(panel).toBeVisible();
  const transfer = panel.getByRole('button', { name: /Перенос объектов между страницами$/ });
  await expect(transfer).toHaveCount(0);
  await board.addPage();
  await page.locator('#btn-pages').click();
  const copy = panel.getByRole('button', { name: /Дублирование с Alt$/ });
  for (const [dot, id, text] of [
    [copy, 'alt-duplicate', 'Alt'],
    [transfer, 'move-between-pages', 'Дождитесь её открытия'],
  ] as const) {
    await dot.click();
    const tip = panel.locator('.tips-current');
    await expect(tip).toHaveAttribute('data-tip-id', id);
    await expect(tip.locator('p')).toContainText(text);
    const video = tip.locator('video');
    await expect(video).toHaveJSProperty('loop', true);
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
  }
});

test('перезагрузка выбирает другой совет в сохранённом порядке', async ({ page, board }) => {
  const dots = page.locator('#tips-panel .tips-dot');
  const keyboardTip = page.getByRole('button', { name: /Перемещение с пробелом$/ });
  await expect(keyboardTip).toBeAttached();
  const labels = () => dots.evaluateAll(items => items.map(item => item.getAttribute('aria-label')));
  const initial = await labels();
  const card = page.locator('#tips-panel .tips-current');
  const initialTip = await card.getAttribute('data-tip-id');
  const saved = await page.evaluate(() => sessionStorage.getItem('abax.tips-order'));
  expect(saved).toBeTruthy();
  expect(new Set(initial).size).toBe(initial.length);
  await page.reload();
  await board.ready();
  await board.tool('p');
  await expect(keyboardTip).toBeAttached();
  expect(await labels()).toEqual(initial);
  expect(await page.evaluate(() => sessionStorage.getItem('abax.tips-order'))).toBe(saved);
  await expect(card).not.toHaveAttribute('data-tip-id', initialTip!);
});

test('последний совет можно изучить в каталоге, новый совет появится на доске', async ({ page, board }) => {
  const panel = page.locator('#tips-panel');
  await panel.getByRole('button', { name: 'Все советы' }).click();
  const catalog = page.locator('#settings-dialog');
  const ids = await catalog.locator('.tips-library-card').evaluateAll(cards => (
    cards.map(card => (card as HTMLElement).dataset.tipId!)
  ));
  await page.evaluate(ids => {
    for (const id of ids) {
      if (id !== 'fit' && id !== 'space-pan') localStorage.setItem('abax.tip-studied.' + id, '1');
    }
  }, ids);
  await page.reload();
  await board.ready();
  await board.tool('p');
  const card = panel.locator('.tips-current');
  await expect(card).toHaveAttribute('data-tip-id', 'space-pan');
  await panel.getByRole('button', { name: 'Теперь я знаю' }).click();
  await expect(panel).toBeHidden();
  const confirmation = page.getByRole('status').filter({ hasText: 'Вы изучили все советы!' });
  await expect(confirmation).toHaveCount(0);

  await page.keyboard.press('Control+Comma');
  await catalog.getByRole('button', { name: 'Советы', exact: true }).click();
  const fit = catalog.locator('[data-tip-id="fit"]');
  await fit.getByRole('button', { name: 'Теперь я знаю' }).click();
  await expect(fit.getByText('Изучено')).toBeVisible();
  await expect(confirmation).toBeVisible();

  await page.reload();
  await board.ready();
  await expect(panel).toBeHidden();
  await expect(confirmation).toHaveCount(0);
  await page.evaluate(() => localStorage.removeItem('abax.tip-studied.laser'));
  await page.reload();
  await board.ready();
  await expect(panel).toBeVisible();
  await expect(card).toHaveAttribute('data-tip-id', 'laser');
  await panel.getByRole('button', { name: 'Попробовать' }).click();
  await expect(card).toHaveAttribute('data-tip-id', 'laser');
  await panel.getByRole('button', { name: 'Теперь я знаю' }).click();
  await expect(panel).toBeHidden();
  await expect(confirmation).toBeVisible();
});

test('закрытие действует в сеансе, переключатель сохраняется, каталог доступен', async ({ page, board }) => {
  const panel = page.locator('#tips-panel');
  await panel.getByRole('button', { name: 'Скрыть советы до конца сеанса' }).click();
  await expect(panel).toBeHidden();
  await page.reload();
  await board.ready();
  await expect(panel).toBeHidden();

  const dialog = page.locator('#settings-dialog');
  const toggle = dialog.getByRole('switch', { name: 'Больше не показывать советы' });
  await page.keyboard.press('Control+Comma');
  await dialog.getByRole('button', { name: 'Советы', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Лазерная указка' })).toBeVisible();
  await toggle.check();
  await page.reload();
  await board.ready();
  await page.keyboard.press('Control+Comma');
  await dialog.getByRole('button', { name: 'Советы', exact: true }).click();
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await page.keyboard.press('Escape');
  await expect(panel).toBeVisible();
});

test('совет ведёт к существующему переключателю привязки и оставляет его значение', async ({ page, board }) => {
  const before = (await board.state()).settings.snapToGrid;
  await page.locator('#tips-panel').getByRole('button', { name: 'Все советы' }).click();
  const dialog = page.locator('#settings-dialog');
  const preview = dialog.locator('[data-tip-id="laser"]');
  await preview.getByRole('button', { name: 'Смотреть демонстрацию' }).click();
  const video = preview.locator('video');
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
  await preview.getByRole('button', { name: 'Пауза' }).click();
  await preview.getByRole('button', { name: 'Смотреть демонстрацию' }).click();
  await expect(video).toHaveJSProperty('paused', false);
  for (const id of ['grid', 'guides', 'smooth-pan']) {
    const copy = dialog.locator(`[data-tip-id="${id}"] p`).first();
    await expect(copy).toContainText('Взаимодействия');
    await expect(copy).toContainText('Масштаб, вид и взаимодействия');
  }
  const wheel = dialog.locator('[data-tip-id="wheel"] p').first();
  await expect(wheel).toContainText('В разделе настроек Доска найдите пункт Колёсико мыши');
  await dialog.locator('[data-tip-id="grid"]').getByRole('button', { name: 'Открыть настройку' }).click();
  await expect(dialog).toHaveCount(0);
  const interactions = page.locator('#main-menu #menu-interactions');
  await expect(interactions).toBeVisible();
  await expect(interactions.getByRole('switch', { name: 'Привязка к сетке' })).toBeFocused();
  expect((await board.state()).settings.snapToGrid).toBe(before);
  await page.keyboard.press('Escape');
  const panel = page.locator('#tips-panel');
  await expect(panel.locator('.tips-current')).toHaveAttribute('data-tip-id', 'grid');
  await expect(panel.getByRole('button', { name: 'Теперь я знаю' })).toBeVisible();
});

test('«Попробовать» у демонстрации показывает пункт меню без открытия окна', async ({ page, context }) => {
  const panel = page.locator('#tips-panel');
  await expect(panel).toBeVisible();
  await page.locator('#zoom-in').click();
  await panel.getByRole('button', { name: /Демонстрация без панелей$/ }).click();
  await expect(panel.locator('.tips-current p')).toContainText('логотипом Abax вверху слева');
  await panel.getByRole('button', { name: 'Попробовать' }).click();
  const item = page.locator('#main-menu').getByRole('button', { name: 'Демонстрация экрана' });
  await expect(item).toBeVisible();
  await expect(item).toBeFocused();
  expect(context.pages()).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(panel.getByRole('button', { name: 'Теперь я знаю' })).toBeVisible();
});

test('гость видит советы для совместной работы и доступных инструментов', async ({ page, context }) => {
  await page.evaluate(async () => {
    await (window as unknown as { __doska: { startLocalRoom(code: string): Promise<void> } }).__doska.startLocalRoom('tips');
  });
  const guest = await context.newPage();
  await guest.goto('/?room=local:tips&name=Guest');
  await expect(guest.locator('body')).toHaveClass(/collab-guest/);
  await expect(guest.locator('body')).toHaveClass(/readonly-mode/);

  const panel = guest.locator('#tips-panel');
  const current = panel.locator('.tips-current');
  const next = panel.getByRole('button', { name: 'Следующий совет' });
  const total = Number((await panel.getByRole('status').innerText()).split('/')[1]);
  const tips = [];
  for (let i = 0; i < total; i++) {
    tips.push(await current.getAttribute('data-tip-id'));
    await next.click();
  }
  expect(tips).toContain('follow');
  expect(tips).toContain('comment');
  expect(tips).not.toContain('spread');
  expect(tips).not.toContain('ink-shape');
});

test.describe('планшет с ограниченным движением', () => {
  test.use({ hasTouch: true, isMobile: true, userAgent: devices['iPad (gen 7)'].userAgent, viewport: { width: 480, height: 760 }, initialTool: null });

  test('показывает жест и статичные кадры, пропускает совет для мыши', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const panel = page.locator('#tips-panel');
    await panel.getByRole('button', { name: /Лазерная указка$/ }).tap();
    await expect(panel.locator('img')).toBeVisible();
    await expect(panel.locator('video')).toBeHidden();
    const current = panel.locator('.tips-current');
    const next = panel.getByRole('button', { name: 'Следующий совет' });
    const total = Number((await panel.getByRole('status').innerText()).split('/')[1]);
    const tips = [];
    for (let i = 0; i < total; i++) {
      tips.push(await current.getAttribute('data-tip-id'));
      await next.tap();
    }
    expect(tips).toContain('touch');
    expect(tips).not.toContain('right-eraser');
    expect(tips).not.toContain('alt-duplicate');
    expect(new Set(tips).size).toBe(total);
    await expect(current).toHaveAttribute('data-tip-id', 'laser');
  });
});

test.describe('ПК с сенсорным экраном', () => {
  test.use({ hasTouch: true, userAgent: devices['Desktop Chrome'].userAgent, viewport: { width: 800, height: 660 } });

  test('совета о жесте двумя пальцами нет на доске и в каталоге', async ({ page }) => {
    expect(await page.evaluate(() => navigator.maxTouchPoints)).toBeGreaterThan(0);
    const panel = page.locator('#tips-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('button', { name: /Холст под двумя пальцами$/ })).toHaveCount(0);
    await panel.getByRole('button', { name: 'Все советы' }).click();
    await expect(page.locator('#settings-dialog [data-tip-id="touch"]')).toHaveCount(0);
  });
});
