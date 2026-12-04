import { expect, test } from './fixtures';
import { test as collaboration } from './host';
import type { CatalogTask } from '../shared/task-catalog';

function storageForPlan(origin: string, plan: 'free' | 'pro' | 'tutor') {
  return { cookies: [], origins: [{ origin, localStorage: [
    { name: 'doska.devMode', value: '1' }, { name: 'doska.plan', value: plan },
  ] }] };
}

test.use({ storageState: async ({ baseURL }, use) => { await use(storageForPlan(baseURL!, 'tutor')); } });

for (const plan of ['free', 'pro'] as const) {
  test.describe(`Задания на тарифе ${plan}`, () => {
    test.use({ storageState: async ({ baseURL }, use) => { await use(storageForPlan(baseURL!, plan)); } });
    test('подсказка, предложение подписки и скрытие кнопки', async ({ page }) => {
      const tasks = page.locator('#btn-tasks');
      await expect(tasks.locator('.tutor-badge')).toBeVisible();
      await tasks.hover();
      await expect(page.getByRole('tooltip')).toHaveAttribute('data-side', 'right');
      await tasks.click();
      const offer = page.getByRole('dialog', { name: 'Задания в Tutor' });
      await expect(offer).toBeVisible();
      await expect(offer.getByText('Попробуйте пробную подписку Tutor на 14 дней')).toBeVisible({ visible: plan === 'free' });
      await offer.getByRole('button', { name: 'Подписка Tutor' }).click();
      await expect(page.locator('.pl-card-tutor .pl-cta')).toBeFocused();
      await page.keyboard.press('Escape');
      await tasks.click();
      await offer.getByRole('button', { name: 'Скрыть кнопку «Задания»' }).click();
      await expect(tasks).toBeHidden();
      await page.reload();
      await expect(tasks).toBeHidden();
      await page.locator('#btn-home').click();
      await page.locator('#main-menu [data-section="hide"]').click();
      const toggle = page.locator('#menu-hide').getByRole('switch', { name: 'Кнопка «Задания»' });
      await expect(toggle).toBeChecked();
      await toggle.uncheck();
      await expect(tasks).toBeVisible();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Control+Comma');
      const setting = page.locator('#settings-dialog').getByRole('switch', { name: 'Кнопка «Задания»' });
      await expect(setting).not.toBeChecked();
      await setting.check();
      await expect(tasks).toBeHidden();
    });
  });
}

test('на широком экране панель сворачивается под кнопку заданий', async ({ page }) => {
  await page.setViewportSize({ width: 935, height: 844 });
  const button = page.locator('#btn-tasks');
  const panel = page.locator('#side-panel');
  const target = (await button.boundingBox())!;
  await button.click();
  await expect.poll(() => panel.evaluate(el => (el as HTMLElement).style.clipPath)).toBe('');
  const frames = await button.evaluate(async el => {
    const panel = document.getElementById('side-panel')!;
    const frames: { top: number; bottom: number; behind: boolean }[] = [];
    (el as HTMLButtonElement).click();
    while (!panel.hidden) {
      const bounds = panel.getBoundingClientRect();
      const insets = panel.style.clipPath.match(/^inset\(([^)]+) round/);
      if (insets) {
        const [top, , bottom] = insets[1].split(' ').map(parseFloat);
        frames.push({
          top: bounds.top + top,
          bottom: bounds.bottom - bottom,
          behind: Number(getComputedStyle(el).zIndex) < Number(getComputedStyle(panel).zIndex),
        });
      }
      await new Promise(requestAnimationFrame);
    }
    return frames;
  });
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.every(frame => frame.behind)).toBe(true);
  expect(Math.abs(frames.at(-1)!.top - target.y)).toBeLessThan(2);
  expect(Math.abs(frames.at(-1)!.bottom - target.y - target.height)).toBeLessThan(2);
});

test('кнопка под меню и взаимоисключение панелей', async ({ board, page }) => {
  const button = page.locator('#btn-tasks');
  const menu = page.locator('#btn-home');
  const panel = page.locator('#side-panel');
  await expect(button).toBeVisible();
  await expect(button.locator('.tutor-badge')).toBeHidden();
  const a = (await menu.boundingBox())!;
  const b = (await button.boundingBox())!;
  expect(Math.abs(a.x - b.x)).toBeLessThan(1);
  expect(b.y - (a.y + a.height)).toBeCloseTo(12, 0);
  expect(b.width).toBe(a.width);
  expect(b.height).toBe(a.height);
  const toolbarX = (await page.locator('#toolbar').boundingBox())!.x;
  await button.click();
  await expect(button).toHaveAttribute('aria-label', 'Свернуть панель');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(panel.getByRole('button', { name: 'Предмет: Математика' })).toBeVisible();
  await expect.poll(async () => {
    const p = (await panel.boundingBox())!;
    const m = (await menu.boundingBox())!;
    const t = (await page.locator('#toolbar').boundingBox())!;
    return [Math.round(p.x), Math.round(m.x - a.x), Math.round(t.x - toolbarX)];
  }).toEqual([12, 372, 372]);
  await page.locator('#btn-notify').click();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(panel.locator('#tasks-panel-body')).toBeHidden();
  await expect(panel.locator('.sp-mode')).toBeVisible();
  await button.click();
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  void board;
});

test.describe('левый Drawer на узком экране', () => {
  test.use({ viewport: { width: 375, height: 844 }, hasTouch: true });

  test('панель заданий закрывается касанием вне неё и крестиком', async ({ page }) => {
    const button = page.locator('#btn-tasks');
    const panel = page.getByRole('dialog', { name: 'Задания' });
    await button.tap();
    await expect(panel).toHaveClass(/drawer-left/);
    await expect.poll(async () => {
      const box = (await panel.boundingBox())!;
      return [box.x, box.y, box.width, box.height];
    }).toEqual([0, 0, 343, 844]);
    await page.touchscreen.tap(365, 500);
    await expect(panel).toBeHidden();
    await expect(button).toBeFocused();

    await button.tap();
    await panel.getByRole('button', { name: 'Закрыть панель' }).tap();
    await expect(panel).toBeHidden();
    await expect(button).toBeFocused();
  });

  test('добавление задания закрывает Drawer', async ({ board, page }) => {
    await page.locator('#btn-tasks').tap();
    const panel = page.getByRole('dialog', { name: 'Задания' });
    await panel.getByRole('searchbox', { name: 'Поиск заданий' }).fill('#45B944');
    await panel.getByRole('button', { name: 'На доску', exact: true }).tap();
    await expect(panel).toBeHidden();
    await expect.poll(async () => (await board.elements()).find(el => el.type === 'task')).toMatchObject({
      type: 'task', title: 'ОГЭ № 19 · ФИПИ #45B944',
    });
  });

  test('Инструменты открывают тот же левый Drawer', async ({ page }) => {
    const more = page.locator('#btn-more-tools');
    await more.tap();
    const panel = page.getByRole('dialog', { name: 'Инструменты' });
    await expect(panel).toHaveClass(/drawer-left/);
    await panel.getByRole('button', { name: 'Закрыть', exact: true }).tap();
    await expect(panel).toBeHidden();
    await expect(more).toBeFocused();
    await more.tap();
    await page.touchscreen.tap(365, 500);
    await expect(panel).toBeHidden();
    await expect(more).toBeFocused();
  });
});

collaboration('у гостя нет кнопки заданий', async ({ host, join }) => {
  await host.page.locator('#btn-tasks').click();
  await host.page.getByRole('searchbox', { name: 'Поиск заданий' }).fill('#45B944');
  await host.page.getByRole('button', { name: 'На доску', exact: true }).click();
  await host.page.locator('#btn-tasks').click();
  const guest = await join(await host.share(), 'Ученик');
  await expect(guest.page.locator('body')).toHaveClass(/collab-guest/);
  await expect(guest.page.locator('#btn-tasks')).toBeHidden();
  await expect.poll(async () => (await guest.board.elements()).find(el => el.type === 'task')).toMatchObject({
    type: 'task', title: 'ОГЭ № 19 · ФИПИ #45B944', answer: '',
  });
  const task = (await guest.board.elements()).find(el => el.type === 'task')!;
  expect(task.solutionMd).toBeUndefined();
});

test('верхняя панель помещается между открытой панелью и краем окна', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const button = page.locator('#btn-tasks');
  const notify = page.locator('#btn-notify');
  const menu = page.locator('#btn-home');
  const panel = page.locator('#side-panel');
  await button.click();
  const left = (await panel.boundingBox())!;
  const home = (await menu.boundingBox())!;
  const chat = (await notify.boundingBox())!;
  expect(home.x).toBeGreaterThanOrEqual(left.x + left.width);
  expect(chat.x + chat.width).toBeLessThanOrEqual(820);
  await expect(page.locator('.export-group')).toBeHidden();
  await notify.click();
  await expect(panel).not.toHaveClass(/sp-left/);
  const right = (await panel.boundingBox())!;
  const share = (await page.locator('#btn-share').boundingBox())!;
  expect(share.x + share.width).toBeLessThanOrEqual(right.x);
  await button.click();
  await expect(panel).toHaveClass(/sp-left/);
});

test('Поиск в строке номеров заданий', async ({ page }) => {
  await page.locator('#btn-tasks').click();
  const search = page.getByRole('searchbox', { name: 'Поиск заданий' });
  const reveal = page.getByRole('button', { name: 'Показать поле поиска' });
  const clear = page.getByRole('button', { name: 'Очистить ввод' });
  const numbers = page.getByRole('group', { name: 'Номер задания' });
  const strip = page.locator('.task-bank-strip');
  const cards = page.locator('.task-bank-card');
  await expect(search).toBeInViewport();
  const initialCount = await cards.count();
  await strip.hover();
  await page.mouse.wheel(0, 350);
  await expect.poll(() => search.evaluate(el =>
    el.getBoundingClientRect().right <= el.parentElement!.getBoundingClientRect().left)).toBe(true);
  await expect(reveal).toBeInViewport();
  await reveal.click();
  await expect(search).toBeInViewport();
  await expect(numbers).toBeVisible();
  await search.click();
  await expect(numbers).toHaveCount(0);
  await expect(clear).toBeVisible();
  await search.fill('#45B944');
  await expect(cards).toHaveCount(1);
  await clear.click();
  await expect(search).toHaveValue('');
  await expect(numbers).toBeVisible();
  await expect(clear).toBeHidden();
  await expect(cards).toHaveCount(initialCount);
});

test('банк: предметы, экзамены, номера, поиск и добавление на доску', async ({ board, page }) => {
  await page.locator('#btn-tasks').click();
  const subject = page.getByRole('button', { name: 'Предмет: Математика' });
  await expect(subject).toBeVisible();
  await subject.click();
  const subjects = page.getByRole('listbox', { name: 'Предмет: Математика' });
  await expect(subjects.getByRole('option', { name: 'Математика' })).toHaveAttribute('aria-selected', 'true');
  for (const name of ['Информатика', 'Физика', 'Русский']) {
    await expect(subjects.getByRole('option', { name: name + ' Скоро' })).toBeDisabled();
  }
  await subject.press('End');
  const active = await subject.getAttribute('aria-activedescendant');
  await expect(subjects.getByRole('option', { name: 'Математика' })).toHaveAttribute('id', active!);
  await subject.press('Escape');
  await expect(subject).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#side-panel')).toBeVisible();

  const exams = page.getByRole('tablist', { name: 'Тип экзамена' });
  await expect(exams.getByRole('tab', { name: 'ОГЭ' })).toHaveAttribute('aria-selected', 'true');
  const numbers = page.getByRole('group', { name: 'Номер задания' });
  const cards = page.locator('.task-bank-card');
  await exams.getByRole('tab', { name: 'ЕГЭ | База', exact: true }).click();
  await expect(numbers.getByRole('button', { name: '№ 21', exact: true })).toBeVisible();
  await expect(cards.filter({ hasText: 'ЕГЭ | Профиль' })).toHaveCount(0);
  for (const [exam, last, count] of [['ВПР', 17, 2], ['ЕГЭ | Профиль', 19, 2], ['ОГЭ', 25, 2]] as const) {
    await exams.getByRole('tab', { name: exam }).click();
    await expect(numbers.getByRole('button', { name: 'Все' })).toHaveAttribute('aria-pressed', 'true');
    const pill = numbers.getByRole('button', { name: '№ ' + last, exact: true });
    await pill.click();
    await expect(pill).toHaveAttribute('aria-pressed', 'true');
    await expect(cards).toHaveCount(count);
    await expect(cards.first()).toContainText(exam + ' · № ' + last);
  }

  await numbers.getByRole('button', { name: 'Все' }).click();
  const search = page.getByRole('searchbox', { name: 'Поиск заданий' });
  await search.focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#btn-tasks')).toHaveAttribute('aria-expanded', 'true');
  await search.fill('#45b944');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('ФИПИ #45B944');
  const tag = cards.first().getByRole('button', { name: 'Геометрия', exact: true });
  await expect(tag).toHaveAttribute('title', 'КЭС 7 Геометрия');
  await tag.click();
  await expect(search).toHaveValue('КЭС 7');
  await expect(cards).toHaveCount(2);
  await search.fill('#45b944');
  await expect(cards).toHaveCount(1);
  const add = cards.first().getByRole('button', { name: 'На доску', exact: true });
  await add.click();
  await add.click();
  const tasks = (await board.elements()).filter(el => el.type === 'task');
  expect(tasks).toHaveLength(2);
  expect(tasks[0]).toMatchObject({
    title: 'ОГЭ № 19 · ФИПИ #45B944', answer: '1', solutionVisibleToStudent: false,
  });
  expect(tasks[0].solutionMd).toBeTruthy();
  expect(tasks[1].x).toBeGreaterThan(tasks[0].x);
  expect(tasks[1].y).toBeGreaterThan(tasks[0].y);
  await expect(page.locator('#task-overlay .task-input')).toHaveCount(2);
});

test('перетаскивает задание ФИПИ с таблицей и сохраняет рисунок без каталога', async ({ board, page }) => {
  const imageFile = 'a'.repeat(64) + '.png';
  const task: CatalogTask = {
    id: 'fipi:fixture', code: '402147', sourceUrl: 'https://ege.fipi.ru/bank/index.php?qid=402147',
    subjectId: 'math', subjectName: 'Математика', boardSubject: 'math', exam: 'ege_base',
    number: null, topic: '', statementMd: '', solutionMd: '', answer: '', published: true, imageCount: 1,
    rich: {
      hint: '',
      assets: [{ url: '', file: 'images/' + imageFile, width: 1, height: 1 }],
      content: { version: 1, blocks: [
        { type: 'table', rows: [[{ header: true, colSpan: 1, rowSpan: 1,
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Гостиница' }] }] }]] },
        { type: 'image', asset: 0, alt: 'Чертёж' },
      ] },
    },
  };
  let catalogOnline = true;
  await page.addInitScript(() => localStorage.setItem('doska.apiUrl', location.origin));
  await page.route('**/api/**', route => {
    if (!catalogOnline) return route.abort();
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/task-catalog') {
      return route.fulfill({ json: [{ id: 'math', name: 'Математика', boardSubject: 'math', exams: ['ege_base'] }] });
    }
    if (path === '/api/task-catalog/tasks') return route.fulfill({ json: { items: [task], hasMore: false, numbers: [], localFipi: true } });
    if (path.endsWith('/fipi-images/' + imageFile)) {
      return route.fulfill({ contentType: 'image/png',
        body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jCt0AAAAASUVORK5CYII=', 'base64') });
    }
    return route.abort();
  });
  await page.reload();
  await board.ready();
  await page.locator('#btn-tasks').click();
  await page.locator('.task-bank-card').locator('header').dragTo(board.canvas, { targetPosition: { x: 900, y: 300 } });
  const overlay = page.locator('#task-overlay');
  const source = overlay.getByRole('link', { name: 'ФИПИ #402147' });
  await expect(source).toBeVisible();
  await expect(source).toHaveAttribute('href', task.sourceUrl);
  await expect(source).toHaveAttribute('target', '_blank');
  await page.context().route(task.sourceUrl, route => route.fulfill({ body: 'Задание ФИПИ' }));
  const [original] = await Promise.all([page.waitForEvent('popup'), source.click()]);
  await expect(original).toHaveURL(task.sourceUrl);
  await original.close();
  await expect(overlay.getByRole('columnheader', { name: 'Гостиница' })).toBeVisible();
  await expect(overlay.getByRole('img', { name: 'Чертёж' })).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect(overlay.getByRole('button', { name: 'Проверить' })).toHaveCount(0);
  const answer = overlay.getByPlaceholder('Ответ для учителя');
  await answer.fill('9300');
  await answer.press('Enter');
  const [el] = await board.elements();
  expect(el).toMatchObject({ catalogTaskId: task.id, manualReview: true, studentDraft: '9300', answer: '' });
  expect(el.attempts).toBeUndefined();
  await page.locator('#btn-undo').click();
  await expect(overlay.getByRole('table')).toHaveCount(0);
  await page.locator('#btn-redo').click();
  await expect(overlay.getByRole('table')).toBeVisible();
  catalogOnline = false;
  await page.reload();
  await board.ready();
  await expect(source).toHaveAttribute('href', task.sourceUrl);
  await expect(overlay.getByRole('columnheader', { name: 'Гостиница' })).toBeVisible();
  await expect.poll(() => overlay.getByRole('img', { name: 'Чертёж' }).evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(1);
});

test('отметка задачи в банке и на доске общая и сохраняется после перезагрузки', async ({ board, page }) => {
  await page.locator('#btn-tasks').click();
  const cards = page.locator('.task-bank-card');
  const bankFlag = cards.first().getByRole('button', { name: 'Отметить задание' });
  const marked = page.getByRole('tab', { name: 'Отмеченные', exact: true });
  const all = page.getByRole('tab', { name: 'Все задачи', exact: true });
  const boardFlag = page.locator('#task-overlay').getByRole('button', { name: 'Отметить задание' });
  await marked.click();
  await expect(page.getByText('Пока нет отмеченных заданий')).toBeVisible();
  await all.click();
  await bankFlag.click();
  await expect(bankFlag).toHaveAttribute('aria-pressed', 'true');
  await marked.click();
  await expect(cards).toHaveCount(1);
  await cards.first().getByRole('button', { name: 'На доску' }).click();
  await expect(boardFlag).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await board.ready();
  await expect(boardFlag).toHaveAttribute('aria-pressed', 'true');
  const toggle = page.locator('#btn-tasks');
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await marked.click();
  await expect(cards).toHaveCount(1);
  await boardFlag.click();
  await expect(boardFlag).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('Пока нет отмеченных заданий')).toBeVisible();
});

test('кнопка заданий скрыта в демонстрации и по ссылкам просмотра', async ({ board, page }) => {
  const [present] = await Promise.all([page.waitForEvent('popup'), page.locator('#btn-present').dispatchEvent('click')]);
  await expect(present.locator('canvas')).toBeVisible();
  await expect(present.locator('#btn-tasks')).toHaveCount(0);
  await present.close();
  const state = await board.state();
  const project = encodeURIComponent(state.project.id);
  const pageId = encodeURIComponent(state.pageId);
  for (const [mode, url] of [
    ['view-project', '/?route=project&projectId=' + project],
    ['view-page', '/?route=page&projectId=' + project + '&pageId=' + pageId],
  ] as const) {
    await page.goto(url);
    await expect.poll(() => page.evaluate(() => (window as any).__doska?.state.linkMode)).toBe(mode);
    await expect(page.locator('#btn-tasks')).toBeHidden();
  }
});
