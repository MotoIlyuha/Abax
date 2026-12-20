import type { Locator, Page } from '@playwright/test';
import { byTip, expect, test } from './fixtures';
import pack from '../src/math/model-pack.json';

const dialog = (page: Page) => page.locator('#settings-dialog');
const editor = (page: Page) => page.locator('#settings-dialog .tbe');
const row = (page: Page, tool: string) => editor(page).locator(`.tbe-row[data-tool="${tool}"]`);
const toolbarOrder = (page: Page) => page.locator('#toolbar .tool').evaluateAll(bs =>
  bs.map(b => (b as HTMLElement).dataset.tool ?? b.id));

/** Панель, сохранённая до появления группы «Рисование»: перо, маркер и ластики — отдельными кнопками. */
async function useLegacyToolbar(page: Page, board: { ready(): Promise<void> }): Promise<void> {
  await page.evaluate(() => {
    const t = (id: string) => ({ type: 'tool', id });
    localStorage.setItem('doska.toolbar', JSON.stringify({
      items: [
        t('select'), t('pen'), t('highlighter'), t('eraser'), t('partEraser'), t('text'), t('stikyNote'), t('spread'), t('task'),
        { type: 'group', id: 'shapes', name: 'Фигуры', tools: ['rect', 'ellipse', 'triangle', 'line', 'arrow', 'poly'] },
        { type: 'group', id: 'solids', name: 'Стереометрия', tools: ['cube', 'box', 'prism', 'pyramid', 'truncPyramid', 'cylinder', 'cone', 'truncCone', 'sphere'] },
        { type: 'group', id: 'pointer', name: 'Указка', tools: ['laser', 'fadePen', 'flash'] },
      ],
      hidden: [t('pan')],
    }));
  });
  await page.reload();
  await board.ready();
}

async function openToolbarSettings(page: Page): Promise<void> {
  await page.locator('#btn-settings').dispatchEvent('click');
  await page.locator('#settings-popover .settings-all').click();
  await page.locator('.sd-nav-item[data-section="toolbar"]').click();
  await expect(editor(page)).toBeVisible();
  // окно выплывает: перетаскивания меряют строки после анимации появления
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
}

/**
 * Перетаскивание мышью: from — за что взять, to — куда бросить;
 * at — доля высоты цели (0.1 — верхний край, 0.5 — середина).
 */
async function drag(page: Page, from: Locator, to: Locator, at = 0.5, dx = 0.5): Promise<void> {
  await from.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await from.hover();
  const a = (await from.boundingBox())!;
  await page.mouse.move(a.x + a.width * 0.35, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width * 0.35, a.y + a.height / 2 + 8, { steps: 2 });
  await expect(page.locator('body')).toHaveClass(/tbe-grabbing/);
  // Уводим указатель из зоны автопрокрутки до измерения цели и сразу попадаем в неё.
  await page.mouse.move(1, a.y + a.height / 2);
  await to.scrollIntoViewIfNeeded();
  const b = (await to.boundingBox())!;
  if (at === 0.1) {
    // После прокрутки проверяем реальное место вставки до отпускания кнопки.
    await expect.poll(async () => {
      const target = (await to.boundingBox())!;
      await page.mouse.move(target.x + target.width * dx, target.y + target.height * at);
      return to.evaluate(el => {
        const mark = document.querySelector('.tbe-indicator');
        return !!mark && Math.abs(mark.getBoundingClientRect().bottom - el.getBoundingClientRect().top) < 3;
      });
    }).toBe(true);
  } else {
    await page.mouse.move(b.x + b.width * dx, b.y + b.height * at);
  }
  await page.mouse.up();
}

test.describe('настройка конфиденциальности', () => {
  test.use({analyticsPrompt:true});
  test('аналитика переключается в разделе «Конфиденциальность»', async ({ board, page }) => {
    await page.route('https://mc.yandex.ru/**', route => route.abort());
    const banner = page.locator('#analytics-banner');
    await expect(banner).toContainText('в разделе «Конфиденциальность»');
    await banner.getByRole('button', { name: 'Отклонить' }).click();

    await page.keyboard.press('Control+Comma');
    const metrika = dialog(page).getByRole('switch', { name: 'Аналитика использования' });
    await dialog(page).getByRole('button', { name: 'Советы', exact: true }).click();
    await expect(metrika).toHaveCount(0);
    await dialog(page).getByRole('button', { name: 'Конфиденциальность' }).click();
    await expect(metrika).toHaveAccessibleDescription(/Помогает улучшать Abax с помощью Яндекс Метрики.*страница перезагрузится/);
    const policy = dialog(page).getByRole('link', { name: 'Политика конфиденциальности' });
    await expect(policy).toHaveAttribute('href', /\/privacy\/index\.html$/);
    const [policyPage] = await Promise.all([page.waitForEvent('popup'), policy.click()]);
    await expect(policyPage.getByRole('heading', { name: 'Политика обработки персональных данных' })).toBeVisible();
    await policyPage.close();
    await expect(metrika).toHaveCSS('opacity', '0');
    await expect(dialog(page).locator('.analytics-settings-switch .switch-track')).toHaveCSS('width', '34px');
    await expect(metrika).not.toBeChecked();
    await Promise.all([page.waitForEvent('framenavigated'), metrika.click()]);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('abax.analytics-consent'))).toBe('accepted');
    await board.ready();
    await page.keyboard.press('Control+Comma');
    await dialog(page).getByRole('button', { name: 'Конфиденциальность' }).click();
    await expect(metrika).toBeChecked();
    await Promise.all([page.waitForEvent('framenavigated'), metrika.click()]);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('abax.analytics-consent'))).toBe('rejected');
  });

});

test('локальные ресурсы показывают прогресс, сохранённый объём и действия с моделью', async ({ page }) => {
  let releaseDownload!: () => void;
  const pendingDownload = new Promise<void>(resolve => { releaseDownload = resolve; });
  await page.route('**/math-model/**', async route => {
    await pendingDownload;
    await route.abort().catch(() => {});
  });
  await page.route('https://huggingface.co/**', route => route.abort());

  const openResources = async () => {
    await page.keyboard.press('Control+Comma');
    await dialog(page).getByRole('button', { name: 'Локальные ресурсы' }).click();
  };
  await openResources();
  const resource = dialog(page).getByRole('region', { name: 'Распознавание рукописных формул' });
  const total = dialog(page).getByText('Всего скачано');
  const hash = resource.getByText(pack.revision);
  await expect(resource.getByRole('status')).toHaveText('Модель не скачана');
  await expect(resource.getByText(/UniMERNet.*208,8\s+МБ/)).toBeVisible();
  await expect(total).toHaveText(/0\s+МБ/);
  await expect(hash).toBeHidden();
  await resource.getByText('Техническая информация').click();
  await expect(hash).toBeVisible();

  await resource.getByRole('button', { name: 'Скачать', exact: true }).click();
  try {
    await expect(resource.getByRole('progressbar', { name: 'Загрузка модели UniMERNet' })).toBeVisible();
    await expect(resource.getByRole('status')).toHaveText('Скачиваем модель…');
    await resource.getByRole('button', { name: 'Отменить загрузку' }).click();
    await expect(resource.getByRole('status')).toHaveText('Модель не скачана');
    await expect(resource.getByRole('progressbar')).toBeHidden();
  } finally {
    releaseDownload();
  }

  await page.evaluate(async keys => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('abax-math-model', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      for (const key of keys) tx.objectStore('files').put(new ArrayBuffer(0), key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, pack.files.map(file => `${pack.revision}/${file.path}`));
  await page.reload();
  await openResources();
  await expect(resource.getByRole('status')).toHaveText('Модель скачана');
  await expect(total).toHaveText(/208,8\s+МБ/);
  const remove = resource.getByRole('button', { name: 'Удалить модель' });
  await remove.click();
  await resource.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(remove).toBeFocused();
  await remove.click();
  await resource.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(resource.getByRole('status')).toHaveText('Модель не скачана');
  await expect(total).toHaveText(/0\s+МБ/);
});

test.describe('окно «Все настройки»', () => {
  test('содержимое профиля прокручивается штатным ползунком', async ({ page }) => {
    await page.setViewportSize({ width: 970, height: 600 });
    await page.keyboard.press('Control+Comma');
    await dialog(page).locator('[data-section="profile"]').click();

    const content = dialog(page).locator('.sd-content');
    const thumb = dialog(page).locator('.sd-main > .oscroll-thumb-y');
    await expect(content).toHaveCSS('scrollbar-width', 'none');
    await content.hover();
    await expect(thumb).toHaveCSS('opacity', '0.9');

    const box = (await thumb.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 100, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => content.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await expect(dialog(page).locator('#sd-title')).toBeInViewport();
  });

  test('открывается из настроек доски и по Ctrl+, закрывается Esc, крестиком и кликом мимо', async ({ page }) => {
    await page.locator('#btn-settings').dispatchEvent('click');
    await page.locator('#settings-popover .settings-all').click();
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('#settings-popover')).toBeHidden();
    await expect(page.locator('.sd-nav-item')).toHaveText(['Профиль', 'Устройства', 'Подписка', 'Доска', 'Панель инструментов', 'Горячие клавиши', 'Локальные ресурсы', 'Советы', 'Конфиденциальность', 'О проекте']);
    await expect(page.locator('#sd-title')).toHaveText('Доска');

    const general = dialog(page).locator('.sd-general');
    await expect(general.getByText('Панель инструментов', { exact: true })).toHaveCount(0);
    await expect(general.getByRole('region', { name: 'Скрыть', exact: true }).getByRole('switch')).toHaveCount(5);
    await expect(general.getByRole('region', { name: 'Взаимодействия' }).getByRole('switch')).toHaveCount(4);
    for (const section of ['Скрыть', 'Взаимодействия']) {
      await expect(general.getByRole('region', { name: section }).locator('.board-setting-switch').first())
        .toHaveCSS('border-top-width', '0px');
    }

    await page.locator('.sd-nav-item', { hasText: 'Панель инструментов' }).click();
    await expect(page.locator('#sd-title')).toHaveText('Панель инструментов');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);

    // открывается на последнем разделе
    await page.keyboard.press('Control+Comma');
    await expect(page.locator('#sd-title')).toHaveText('Панель инструментов');
    await page.locator('.sd-close').click();
    await expect(dialog(page)).toHaveCount(0);

    await page.keyboard.press('Control+Comma');
    await page.mouse.click(10, 450);
    await expect(dialog(page)).toHaveCount(0);
  });

  test('предпросмотры идут по порядку, наведение прерывает автопоказ и повторяет выбранный пример', async ({ page }) => {
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    await page.keyboard.press('Control+Comma');
    const general = dialog(page).locator('.sd-general');
    const wheel = general.getByRole('group', { name: 'Колёсико мыши' });
    const pages = general.getByRole('group', { name: 'Анимация перехода на другую страницу' });
    const preview = (group: Locator) => group.locator('button.is-previewing');
    await page.clock.runFor(440);
    const wheelNames = ['Прокрутка', 'Масштаб'];
    const pageNames = ['Нет', 'Слайд', 'Затухание', 'Приближение'];
    for (let i = 0; i <= pageNames.length; i++) {
      await expect(preview(wheel)).toHaveText(wheelNames[i % wheelNames.length]);
      await expect(preview(pages)).toHaveText(pageNames[i % pageNames.length]);
      if (i < pageNames.length) await page.clock.runFor(2000);
    }
    await expect(wheel.getByRole('button', { pressed: true })).toHaveText('Масштаб');
    await expect(pages.getByRole('button', { pressed: true })).toHaveText('Слайд');

    const fade = pages.getByRole('button', { name: 'Затухание' });
    await fade.hover();
    await expect(preview(wheel)).toHaveCount(0);
    await expect(preview(pages)).toHaveText('Затухание');
    await fade.evaluate(el => {
      const observed = { replays: 0 };
      el.addEventListener('pointerleave', () => observer.disconnect(), { once: true });
      const observer = new MutationObserver(records => {
        observed.replays += records.filter(record => !record.oldValue?.includes('is-previewing')).length;
        el.setAttribute('data-replays', String(observed.replays));
      });
      observer.observe(el, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
    });
    await page.clock.runFor(4100);
    await expect(fade).toHaveAttribute('data-replays', '2');
    await expect(pages.getByRole('button', { pressed: true })).toHaveText('Слайд');
    await page.mouse.move(8, 8);
    await page.clock.runFor(1000);
    await expect(preview(wheel)).toHaveCount(0);
    await expect(preview(pages)).toHaveCount(0);
    await pages.dispatchEvent('wheel');
    await page.clock.runFor(1000);
    await expect(preview(pages)).toHaveCount(0);
    await page.clock.runFor(900);
    await expect(preview(wheel)).toHaveText('Прокрутка');
    await expect(preview(pages)).toHaveText('Нет');

    const instant = pages.getByRole('button', { name: 'Нет', exact: true });
    const before = instant.locator('.board-demo-page-before');
    await instant.hover();
    const wasHidden = await before.evaluate(el => (el as HTMLElement).hidden);
    await page.clock.runFor(2000);
    await expect(before).toHaveJSProperty('hidden', !wasHidden);
  });

  test('предпросмотры запускаются при выборе, вкладки показывают появление меню', async ({ page }) => {
    await page.keyboard.press('Control+Comma');
    const general = dialog(page).locator('.sd-general');
    const wheel = general.getByRole('group', { name: 'Колёсико мыши' });
    const pages = general.getByRole('group', { name: 'Анимация перехода на другую страницу' });
    for (const [group, name, duration] of [[wheel, 'Масштаб', 900], [pages, 'Затухание', 900]] as const) {
      await expect(group.getByRole('button', { pressed: true })).toHaveCount(1);
      const option = group.getByRole('button', { name });
      expect(await option.evaluate((el, duration) => {
        (el as HTMLButtonElement).click();
        return el.getAnimations({ subtree: true }).some(a => a.playState === 'running' && a.effect?.getTiming().duration === duration);
      }, duration)).toBe(true);
      await expect(option).toHaveAttribute('aria-pressed', 'true');
    }
    const instant = pages.getByRole('button', { name: 'Нет', exact: true });
    await instant.click();
    await expect(instant.locator('.board-demo-page [hidden]')).toHaveCount(1);
    await expect(pages).toHaveJSProperty('childElementCount', 4);

    const menu = general.locator('.board-animation-menu');
    const play = general.getByRole('button', { name: 'Проиграть пример появления меню' });
    expect(await play.evaluate(el => {
      (el as HTMLButtonElement).click();
      return el.parentElement!.querySelector('.board-animation-menu')!.classList.contains('mm-morph');
    })).toBe(true);
    await general.getByRole('tab', { name: 'Улучшенные' }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(general.getByRole('tab', { name: 'Обычные' })).toHaveAttribute('aria-selected', 'true');
    expect(await play.evaluate(el => {
      (el as HTMLButtonElement).click();
      return el.parentElement!.querySelector('.board-animation-menu')!.classList.contains('mm-in');
    })).toBe(true);
    await page.keyboard.press('ArrowLeft');
    await expect(general.getByRole('tab', { name: 'Выкл' })).toHaveAttribute('aria-selected', 'true');
    await expect(menu).toBeVisible();
    await expect(menu).not.toHaveClass(/mm-(?:in|morph)/);
    await expect(page.locator('body')).toHaveClass(/no-ui-anim/);
  });

  test('переключатели доски синхронизируются с главным меню', async ({ page }) => {
    await page.keyboard.press('Control+Comma');
    await dialog(page).getByRole('switch', { name: 'Кнопка экспорта' }).check();
    await dialog(page).getByRole('switch', { name: 'Плавное движение' }).uncheck();
    await page.keyboard.press('Escape');
    await expect(page.locator('#btn-export')).toBeHidden();
    await page.locator('#btn-home').click();
    await page.locator('#main-menu [data-section="hide"]').click();
    await expect(page.locator('#menu-hide').getByRole('switch', { name: 'Кнопка экспорта' })).toBeChecked();
    await page.locator('#main-menu [data-section="interactions"]').click();
    const smoothPan = page.locator('#menu-interactions').getByRole('switch', { name: 'Плавное движение' });
    await expect(smoothPan).not.toBeChecked();
    await smoothPan.check();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+Comma');
    await expect(dialog(page).getByRole('switch', { name: 'Плавное движение' })).toBeChecked();
  });

  test('переключатель демонстрации экрана меняет главное меню и сохраняет выбор', async ({ board, page }) => {
    const menuItem = page.locator('#main-menu [data-action="present"]');
    const control = dialog(page).getByRole('region', { name: 'Главное меню' })
      .getByRole('switch', { name: 'Показывать кнопку «Демонстрация экрана»' });

    await page.keyboard.press('Control+Comma');
    await expect(control).toBeChecked();
    await control.uncheck();
    await expect(menuItem).toHaveJSProperty('hidden', true);

    await page.reload();
    await board.ready();
    await page.keyboard.press('Control+Comma');
    await expect(control).not.toBeChecked();
    await expect(menuItem).toHaveJSProperty('hidden', true);
    await control.check();
    await expect(menuItem).toHaveJSProperty('hidden', false);
  });

  test('пока окно открыто, клавиши не достаются доске', async ({ board, page }) => {
    await board.rect(300, 300, 400, 400);
    await board.tool('v');
    await board.click({ x: 300, y: 350 });
    expect((await board.state()).selection).toHaveLength(1);
    await page.keyboard.press('Control+Comma');
    await page.keyboard.press('Delete');
    await page.keyboard.press('e');
    await page.keyboard.press('Control+z');
    expect(await board.count()).toBe(1);
    expect((await board.state()).tool).toBe('select');
    await page.keyboard.press('Escape');
    // у выделенного прямоугольника стоит текстовый курсор: tool() сперва снимет выделение
    await board.tool('e');
    expect((await board.state()).tool).toBe('eraser');
  });

  test('раздел «О проекте»: версия и ссылки на репозиторий', async ({ page }) => {
    await page.keyboard.press('Control+Comma');
    await page.locator('.sd-nav-item[data-section="about"]').click();
    await expect(page.locator('#sd-title')).toHaveText('О проекте');
    const about = page.locator('#settings-dialog .sd-about');
    await expect(about.locator('.sd-about-name')).toHaveText('Abaxἄβαξ');
    await expect(about.locator('.sd-about-logo')).toHaveJSProperty('naturalWidth', 256);
    await expect(about.locator('.sd-about-version')).toHaveText(/^Версия \d+\.\d+\.\d+$/);
    const source = about.getByRole('link', { name: 'Исходный код на GitHub' });
    await expect(source).toHaveAttribute('href', 'https://github.com/MotoIlyuha/Abax');
    await expect(source).toHaveAttribute('target', '_blank');
    await expect(about.getByRole('link', { name: 'Сообщить о проблеме' }))
      .toHaveAttribute('href', 'https://github.com/MotoIlyuha/Abax/issues');
    await expect(about.getByRole('link', { name: 'Контакты и реквизиты' }))
      .toHaveAttribute('href', /\/contacts\/index\.html$/);
  });

  test('«О проекте»: если нажать и задержать логотип, всплывает тост', async ({ page }) => {
    await page.keyboard.press('Control+Comma');
    await page.locator('.sd-nav-item[data-section="about"]').click();
    const logo = page.locator('#settings-dialog .sd-about-logo');
    const box = (await logo.boundingBox())!;
    const toast = page.locator('#toast');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    // короткий клик — ничего
    await page.mouse.down();
    await page.waitForTimeout(200);
    await page.mouse.up();
    await page.waitForTimeout(800);
    await expect(toast).toHaveCount(0);
    // нажать и держать
    await page.mouse.down();
    await expect(toast).toBeVisible({ timeout: 2000 });
    await page.mouse.up();
    await expect(toast).toHaveText('Сделано для Инны с любовью от Ильи 💚');
    // тост поверх окна настроек и сам исчезает
    await expect(page.locator('#settings-dialog')).toBeVisible();
    await expect(toast).toBeHidden({ timeout: 6000 });
  });
});

test.describe('сенсорное устройство', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('настройка колёсика скрыта', async ({ page }) => {
    await page.keyboard.press('Control+Comma');
    await dialog(page).getByRole('button', { name: 'Доска', exact: true }).tap();
    const general = dialog(page).locator('.sd-general');
    await expect(general).toBeVisible();
    await expect(general.getByText('Колёсико мыши', { exact: true })).toBeHidden();
    await expect(general.getByRole('group', { name: 'Анимация перехода на другую страницу' })).toBeVisible();
  });

  test('список и раздел занимают весь экран, кнопка «Назад» возвращает к списку', async ({ page }) => {
    const settings = dialog(page);
    await page.getByRole('button', { name: 'Меню', exact: true }).tap();
    await page.locator('#main-menu').getByRole('button', { name: 'Настройки', exact: true }).tap();
    expect(await settings.locator('.sd-window').boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });
    await expect(settings.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible();
    const nav = settings.getByRole('navigation', { name: 'Разделы настроек' });
    await expect(nav.getByRole('button', { name: 'Советы' })).toBeVisible();
    await expect(settings.locator('.sd-content')).toHaveCount(0);

    await nav.getByRole('button', { name: 'Доска', exact: true }).tap();
    await expect(settings.getByRole('heading', { name: 'Доска', exact: true })).toBeVisible();
    await expect(nav).toHaveCount(0);
    const back = settings.getByRole('button', { name: 'Назад к разделам' });
    await expect(back).toBeFocused();
    await back.tap();
    await expect(nav.getByRole('button', { name: 'Доска', exact: true })).toBeFocused();
    await expect(settings.locator('.sd-content')).toHaveCount(0);

    await nav.getByRole('button', { name: 'Профиль', exact: true }).tap();
    await settings.getByRole('button', { name: 'Закрыть настройки' }).tap();
    await page.keyboard.press('Control+Comma');
    await expect(settings.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible();
  });

  test('свайп вправо возвращает к разделам, вертикальный жест прокручивает текущий экран', async ({ page, context }) => {
    const settings = dialog(page);
    await page.keyboard.press('Control+Comma');
    await settings.getByRole('button', { name: 'Доска', exact: true }).tap();
    const content = settings.locator('.sd-content');
    expect(await content.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
    await settings.locator('.sd-main').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));

    const cdp = await context.newCDPSession(page);
    async function swipe(x: number, y: number, dx: number, dy: number): Promise<void> {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let i = 1; i <= 6; i++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove', touchPoints: [{ x: x + dx * i / 6, y: y + dy * i / 6 }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }

    await swipe(25, 620, 0, -320);
    await expect.poll(() => content.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await expect(settings.getByRole('heading', { name: 'Доска', exact: true })).toBeVisible();

    await swipe(25, 125, 245, 0);
    await expect(settings.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible();
    await expect(settings.getByRole('button', { name: 'Доска', exact: true })).toBeFocused();
    await expect(content).toHaveCount(0);
  });

  test('при смене ширины остаётся открытым текущий раздел', async ({ page }) => {
    const settings = dialog(page);
    await page.keyboard.press('Control+Comma');
    await settings.getByRole('button', { name: 'Доска', exact: true }).tap();
    await page.setViewportSize({ width: 1100, height: 844 });
    await expect(settings.getByRole('navigation', { name: 'Разделы настроек' })).toBeVisible();
    await expect(settings.getByRole('heading', { name: 'Доска', exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(settings.getByRole('button', { name: 'Назад к разделам' })).toBeVisible();
    await expect(settings.getByRole('heading', { name: 'Доска', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(settings.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible();
  });
});

test.describe('настройка панели инструментов', () => {
  test('порядок кнопок меняется перетаскиванием и сохраняется', async ({ board, page }) => {
    await useLegacyToolbar(page, board);
    await openToolbarSettings(page);
    expect((await toolbarOrder(page)).slice(0, 3)).toEqual(['select', 'pen', 'highlighter']);
    await drag(page, row(page, 'pen'), row(page, 'select'), 0.1);
    await expect(editor(page).locator('.tbe-list[data-list="items"] > .tbe-entry').first()).toHaveAttribute('data-tool', 'pen');
    expect((await toolbarOrder(page)).slice(0, 3)).toEqual(['pen', 'select', 'highlighter']);
    // нижний край строки — вставка после неё
    await drag(page, row(page, 'pen'), row(page, 'highlighter'), 0.9);
    expect((await toolbarOrder(page)).slice(0, 3)).toEqual(['select', 'highlighter', 'pen']);
    await drag(page, row(page, 'select'), row(page, 'pen'), 0.9);
    expect((await toolbarOrder(page)).slice(0, 3)).toEqual(['highlighter', 'pen', 'select']);

    await page.reload();
    await board.ready();
    expect((await toolbarOrder(page)).slice(0, 3)).toEqual(['highlighter', 'pen', 'select']);
  });

  test('инструмент, брошенный на другой, образует именованную группу', async ({ board, page }) => {
    await useLegacyToolbar(page, board);
    await openToolbarSettings(page);
    await drag(page, row(page, 'eraser'), row(page, 'pen'), 0.5);
    const name = editor(page).locator('input.tbe-group-name');
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('Группа 1');
    await name.fill('Рисование');
    await page.keyboard.press('Enter');
    const card = editor(page).locator('.tbe-group', { hasText: 'Рисование' });
    await expect(card.locator('.tbe-row')).toHaveCount(2);

    // в группу можно добавить ещё инструмент — бросить на её заголовок
    await drag(page, row(page, 'highlighter'), card.locator('.tbe-group-head'), 0.7);
    await expect(card.locator('.tbe-row')).toHaveCount(3);
    await page.keyboard.press('Escape');

    const btn = page.locator('#toolbar [data-tools="pen eraser highlighter"]');
    await expect(btn).toBeVisible();
    await expect(page.locator('#toolbar .tool[data-tool="pen"]')).toHaveCount(0);
    await btn.click();
    const panel = page.locator('.ctx-panel[data-kind="shapes"]');
    await expect(panel.locator('.panel-grip span')).toHaveText('Рисование');
    await panel.locator('[data-shape="highlighter"]').click();
    expect((await board.state()).tool).toBe('highlighter');
    await expect(btn).toHaveClass(/active/);
    await expect(btn).toHaveAttribute('data-shape', 'highlighter');

    // переименование кликом по названию
    await page.keyboard.press('Control+Comma');
    await card.locator('.tbe-group-name').click();
    await editor(page).locator('input.tbe-group-name').fill('Пишем');
    await page.keyboard.press('Enter');
    await expect(card).toHaveCount(0);
    await expect(editor(page).locator('.tbe-group', { hasText: 'Пишем' })).toHaveCount(1);

    // разгруппировать — инструменты встают на место группы
    await editor(page).locator('.tbe-group', { hasText: 'Пишем' }).getByRole('button', { name: 'Настроить' }).click();
    await editor(page).getByRole('button', { name: 'Разгруппировать' }).click();
    await expect(editor(page).locator('.tbe-group', { hasText: 'Пишем' })).toHaveCount(0);
    expect((await toolbarOrder(page)).slice(0, 5)).toEqual(['select', 'pen', 'eraser', 'highlighter', 'partEraser']);
  });

  test('новая группа кнопкой, инструмент перетаскивается в неё', async ({ page }) => {
    await openToolbarSettings(page);
    await editor(page).locator('.tbe-add-group').click();
    const name = editor(page).locator('input.tbe-group-name');
    await expect(name).toBeFocused();
    await name.fill('Пусто пока');
    await page.keyboard.press('Escape'); // Esc отменяет переименование, окно остаётся
    await expect(dialog(page)).toBeVisible();
    const card = editor(page).locator('.tbe-group', { hasText: 'Группа 1' });
    await expect(card.locator('.tbe-group-empty')).toBeVisible();
    // пустую группу на панель не выводим
    await expect(page.locator('#toolbar [data-ctx^="grp-"]')).toHaveCount(0);
    await drag(page, row(page, 'text'), card.locator('.tbe-group-empty'));
    await expect(card.locator('.tbe-row[data-tool="text"]')).toBeVisible();
    await expect(page.locator('#toolbar [data-tools="text"]')).toHaveCount(1);
  });

  test('скрытие кнопкой и перетаскиванием; скрытый инструмент доступен с клавиатуры', async ({ board, page }) => {
    await useLegacyToolbar(page, board);
    await openToolbarSettings(page);
    await row(page, 'highlighter').locator('.tbe-hide').click();
    await expect(editor(page).locator('.tbe-list[data-list="hidden"] .tbe-row[data-tool="highlighter"]')).toBeVisible();
    await expect(page.locator('#toolbar .tool[data-tool="highlighter"]')).toHaveCount(0);

    // группа целиком — в «Скрытые»
    await drag(page, editor(page).locator('.tbe-group[data-group="shapes"] .tbe-group-head'), editor(page).locator('.tbe-list[data-list="hidden"]'), 0.8);
    await expect(editor(page).locator('.tbe-list[data-list="hidden"] .tbe-group[data-group="shapes"]')).toBeVisible();
    await expect(page.locator('#btn-shapes')).toHaveCount(0);

    // инструмент из скрытой группы — обратно на панель перетаскиванием
    await drag(page, row(page, 'ellipse'), row(page, 'select'), 0.1);
    await expect.poll(async () => (await toolbarOrder(page))[0]).toBe('ellipse');

    await page.keyboard.press('Escape');
    await board.tool('m');
    expect((await board.state()).tool).toBe('highlighter');
    await board.tool('r');
    expect((await board.state()).tool).toBe('rect');

    await page.reload();
    await board.ready();
    await expect(page.locator('#btn-shapes')).toHaveCount(0);
    await openToolbarSettings(page);
    await editor(page).locator('.tbe-group[data-group="shapes"] .tbe-group-head .tbe-show').click();
    await expect(page.locator('#btn-shapes')).toBeVisible();
  });

  test('горячие клавиши: назначение, конфликт, запрещённая, снятие', async ({ board, page }) => {
    await useLegacyToolbar(page, board);
    await openToolbarSettings(page);
    const status = editor(page).locator('.tbe-status');
    const penKey = row(page, 'pen').locator('.tbe-key');
    await expect(penKey).toHaveText('P');

    await penKey.click();
    await expect(penKey).toHaveClass(/capturing/);
    await page.keyboard.press('b');
    await expect(status).toContainText('занята');
    await expect(status).toHaveClass(/error/);
    await page.keyboard.press('r');
    await expect(penKey).toHaveText('R');
    await expect(row(page, 'rect').locator('.tbe-key')).toHaveText('-');
    await expect(status).toContainText('Прямоугольник');

    // клавиша для инструмента, у которого её не было
    await row(page, 'cube').locator('.tbe-key').click();
    await page.keyboard.press('3');
    await expect(row(page, 'cube').locator('.tbe-key')).toHaveText('3');

    // Backspace снимает, Esc отменяет назначение
    await row(page, 'eraser').locator('.tbe-key').click();
    await page.keyboard.press('Backspace');
    await expect(row(page, 'eraser').locator('.tbe-key')).toHaveText('-');
    await row(page, 'text').locator('.tbe-key').click();
    await page.keyboard.press('Escape');
    await expect(row(page, 'text').locator('.tbe-key')).toHaveText('T');
    await expect(dialog(page)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(byTip(page.locator('#toolbar'), 'Перо (R)')).toHaveCount(1);
    await board.tool('t');
    await board.tool('r');
    expect((await board.state()).tool).toBe('pen');
    await board.tool('3');
    expect((await board.state()).tool).toBe('cube');
    await board.tool('e');
    expect((await board.state()).tool).toBe('cube');

    await page.reload();
    await board.ready();
    await board.tool('r');
    expect((await board.state()).tool).toBe('pen');
  });

  test('«Сбросить» возвращает панель по умолчанию', async ({ page }) => {
    await openToolbarSettings(page);
    const defaults = await toolbarOrder(page);
    await row(page, 'text').locator('.tbe-hide').click();
    await row(page, 'select').locator('.tbe-key').click();
    await page.keyboard.press('q');
    expect(await toolbarOrder(page)).not.toEqual(defaults);
    page.once('dialog', d => void d.accept());
    await editor(page).locator('.tbe-reset').click();
    expect(await toolbarOrder(page)).toEqual(defaults);
    await expect(row(page, 'select').locator('.tbe-key')).toHaveText('V');
  });
});

test('профессиональные инструменты из боковой панели можно скрывать и возвращать', async ({ page, board }) => {
  await page.locator('#btn-more-tools').click();
  const panel = page.getByRole('complementary', { name: 'Инструменты' });
  await panel.getByRole('button', { name: 'Убрать все инструменты' }).click();
  await panel.getByRole('button', { name: 'Добавить все инструменты' }).click();
  await page.keyboard.press('Escape');
  await openToolbarSettings(page);
  const group = editor(page).locator('.tbe-group[data-group="professional-solids"]');
  const preview = editor(page).locator('[data-preview-group="professional-solids"]');
  const plane = page.locator('#toolbar [data-tool="coordinatePlane"]');
  await expect(preview).toHaveCount(1);
  await group.locator('.tbe-group-head .tbe-hide').click();
  await expect(preview).toHaveCount(0);
  await expect(page.locator('#btn-professional-solids')).toHaveCount(0);
  await row(page, 'coordinatePlane').locator('.tbe-hide').click();
  await expect(plane).toHaveCount(0);
  await page.reload();
  await board.ready();
  await expect(plane).toHaveCount(0);
  await openToolbarSettings(page);
  await group.locator('.tbe-group-head .tbe-show').click();
  await row(page, 'coordinatePlane').locator('.tbe-show').click();
  await expect(preview).toHaveCount(1);
  await expect(plane).toHaveCount(1);
});
