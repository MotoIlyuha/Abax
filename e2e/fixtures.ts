import { test as base, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';

export type El = Record<string, any>;
type Pt = { x: number; y: number };

/** Снимок состояния приложения через отладочный window.__doska (см. src/main.ts). */
export interface Snapshot {
  tool: string;
  selection: string[];
  camera: { x: number; y: number; zoom: number };
  style: { color: string; width: number; opacity?: number };
  stikyNoteColor: string;
  pageId: string;
  view: string;
  dirty: boolean;
  settings: Record<string, unknown>;
  project: { id: string; name: string; pages: { id: string; name: string; grid: string; count: number }[] };
  projects: { id: string; name: string; pageCount: number }[];
  grid: string;
  livePoly: number | null;
  fadeStrokes: number;
  laserPts: number;
  flashes: number;
}

/**
 * Окно первого входа (Ночь №4) не мешает старым тестам: до загрузки страницы кладётся готовый профиль
 * (знакомство пройдено, имени нет — автор по-прежнему «Автор»). Если тест положил свой профиль — он не трогается.
 */
export async function skipOnboarding(ctx: BrowserContext, analyticsPrompt = false): Promise<void> {
  await ctx.addInitScript(showPrompt => {
    try {
      if (!showPrompt && !localStorage.getItem('abax.analytics-consent')) localStorage.setItem('abax.analytics-consent','rejected');
      if (!localStorage.getItem('doska.profile')) {
        localStorage.setItem('doska.profile', JSON.stringify({ name: '', cursorId: 'default', onboarded: true, updatedAt: 1 }));
      }
    } catch { /* хранилище недоступно */ }
  }, analyticsPrompt);
}

/** Страница-доска: чтение состояния и рисование в координатах сцены. */
export class Board {
  readonly canvas: Locator;
  readonly quickMenu: Locator;

  constructor(readonly page: Page) {
    this.canvas = page.locator('#board');
    this.quickMenu = page.locator('#quick-menu');
  }

  async open(path = '/', initialTool: 'pen' | 'select' | null = 'pen', analyticsPrompt = false): Promise<void> {
    // в сеть тесты не ходят: проверка обновлений при запуске видит «нет связи»
    // (тесты обновлений подставляют свой ответ GitHub, см. e2e/updates.spec.ts); на весь контекст —
    // и ссылки «Скачать», открытые в новой вкладке
    await this.page.context().route(/^https:\/\/(api\.)?github\.com\//, route => route.abort());
    await skipOnboarding(this.page.context(), analyticsPrompt);
    await this.page.goto(path);
    await this.ready();
    if (initialTool) await this.tool(initialTool === 'pen' ? 'p' : 'v');
  }

  async ready(): Promise<void> {
    await this.page.waitForFunction(() => !!(window as any).__doska);
    await expect(this.page.locator('#toolbar .tool').first()).toBeVisible();
  }

  /** Загружает сохранённое расположение панели из прежних настроек. */
  async loadToolbarPosition(pos: 'left' | 'top' | 'right' | 'bottom'): Promise<void> {
    await this.page.evaluate(toolbarPos => {
      const saved = JSON.parse(localStorage.getItem('doska.settings') ?? '{}');
      localStorage.setItem('doska.settings', JSON.stringify({ ...saved, toolbarPos, toolbarFloat: null }));
    }, pos);
    await this.page.reload();
    await this.ready();
  }

  elements(): Promise<El[]> {
    // src картинок обрезаем: data URL бывают по мегабайту
    return this.page.evaluate(() => (window as any).__doska.state.board.elements.map((e: any) =>
      e.type === 'image' ? { ...e, src: e.src.slice(0, 32) } : e));
  }

  async count(type?: string): Promise<number> {
    const els = await this.elements();
    return type ? els.filter(e => e.type === type).length : els.length;
  }

  /** Дождаться, пока камера перестанет двигаться (плавный масштаб, перелёт, инерция). */
  async settleCamera(): Promise<void> {
    let prev = '';
    await expect.poll(async () => {
      const cur = JSON.stringify((await this.state()).camera);
      const still = cur === prev;
      prev = cur;
      await this.page.waitForTimeout(100);
      return still;
    }, { timeout: 5000 }).toBe(true);
  }

  state(): Promise<Snapshot> {
    return this.page.evaluate(() => {
      const s = (window as any).__doska.state;
      return {
        tool: s.tool,
        selection: [...s.selection],
        camera: { ...s.camera },
        style: { ...s.style },
        stikyNoteColor: s.stikyNoteColor,
        pageId: s.pageId,
        view: s.view,
        dirty: s.dirty,
        settings: { ...s.settings },
        project: {
          id: s.project.id,
          name: s.project.name,
          pages: s.project.pages.map((p: any) => ({ id: p.id, name: p.name, grid: p.grid, count: p.elements.length })),
        },
        projects: s.projects.map((m: any) => ({ id: m.id, name: m.name, pageCount: m.pageCount })),
        grid: s.board.grid,
        livePoly: s.livePoly ? s.livePoly.pts.length : null,
        fadeStrokes: s.fadeStrokes.length,
        laserPts: s.laserPts.length,
        flashes: s.flashes.length,
      };
    });
  }

  /** Сцена → координаты окна с учётом камеры. */
  async screen(p: Pt): Promise<Pt> {
    const box = (await this.canvas.boundingBox())!;
    const cam = (await this.state()).camera;
    return { x: box.x + (p.x - cam.x) * cam.zoom, y: box.y + (p.y - cam.y) * cam.zoom };
  }

  async move(p: Pt, steps = 1): Promise<void> {
    const s = await this.screen(p);
    await this.page.mouse.move(s.x, s.y, { steps });
  }

  async click(p: Pt, opts: { button?: 'left' | 'right'; modifiers?: string[] } = {}): Promise<void> {
    const s = await this.screen(p);
    for (const m of opts.modifiers ?? []) await this.page.keyboard.down(m);
    await this.page.mouse.click(s.x, s.y, { button: opts.button });
    for (const m of opts.modifiers ?? []) await this.page.keyboard.up(m);
  }

  async dblclick(p: Pt): Promise<void> {
    const s = await this.screen(p);
    await this.page.mouse.dblclick(s.x, s.y);
  }

  /** Протягивание по точкам сцены (модификаторы зажимаются на всё время). */
  async drag(points: Pt[], opts: { modifiers?: string[]; steps?: number } = {}): Promise<void> {
    // экранные координаты считаем заранее: во время протягивания камера может меняться
    const screens: Pt[] = [];
    for (const p of points) screens.push(await this.screen(p));
    for (const m of opts.modifiers ?? []) await this.page.keyboard.down(m);
    await this.page.mouse.move(screens[0].x, screens[0].y);
    await this.page.mouse.down();
    for (const s of screens.slice(1)) await this.page.mouse.move(s.x, s.y, { steps: opts.steps ?? 6 });
    await this.page.mouse.up();
    for (const m of opts.modifiers ?? []) await this.page.keyboard.up(m);
  }

  /**
   * Инструмент горячей клавишей (фокус уводим с полей ввода). У выделенной фигуры стоит текстовый
   * курсор и буква ушла бы в её надпись — сперва Esc снимает выделение, как сделал бы пользователь.
   */
  async tool(key: string): Promise<void> {
    await this.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    if (await this.page.locator('.shape-caret').count() > 0) await this.page.keyboard.press('Escape');
    await this.page.keyboard.press(key);
  }

  /** Инструмент из группы тулбара: Рисование / Фигуры / Стереометрия / Указка. */
  async groupTool(group: 'draw' | 'shapes' | 'solids' | 'pointer', id: string): Promise<void> {
    const trigger = this.page.locator('#btn-' + group);
    const tool = this.page.locator('#ctx-layer .ctx-panel [data-shape="' + id + '"]');
    if (!await tool.isVisible()) await trigger.click();
    await tool.click();
    await expect.poll(async () => (await this.state()).tool).toBe(id);
  }

  /** Тип сетки — кнопкой с иконкой сетки в группе масштаба. */
  async grid(mode: string): Promise<void> {
    await this.page.locator('#view-grid-icon').click();
    await this.page.locator('#view-menu button', { hasText: GRID_LABELS[mode] }).click();
    await expect(this.page.locator('#view-menu')).toBeHidden();
    await expect.poll(async () => (await this.state()).grid).toBe(mode);
  }

  /** Переключатель в подменю «Взаимодействия» меню «Масштаб, вид и взаимодействия»; меню затем закрывается. */
  async toggleInteraction(text: string): Promise<void> {
    await this.page.locator('#zoom-label').click();
    await this.page.locator('#view-menu [data-view="interactions"]').click();
    await this.page.locator('#view-menu .view-switch', { hasText: text }).click();
    await this.page.keyboard.press('Escape');
    await expect(this.page.locator('#view-menu')).toBeHidden();
  }

  /** Домашняя страница проектов — пункт «Домой» в меню логотипа. */
  async home(): Promise<void> {
    await this.page.locator('#btn-home').click();
    await this.page.locator('#main-menu [data-action="home"]').click();
    await expect(this.page.locator('#home')).toBeVisible();
  }

  /** С домашней страницы обратно к доске — логотип в её шапке. */
  async back(): Promise<void> {
    await this.page.locator('#home .home-logo').click();
    await expect(this.page.locator('#home')).toBeHidden();
  }

  /** «Экспорт в PNG» из меню кнопки экспорта в шапке. */
  async exportPng(): Promise<void> {
    await this.page.locator('#btn-export').click();
    await this.page.locator('#export-menu [data-action="png"]').click();
  }

  async rect(x0: number, y0: number, x1: number, y1: number): Promise<El> {
    await this.tool('r');
    await this.drag([{ x: x0, y: y0 }, { x: x1, y: y1 }]);
    const els = await this.elements();
    return els[els.length - 1];
  }

  /** Показать список страниц под плавающей кнопкой (клавишей B: кнопка при одной странице добавляет вторую). */
  async openPages(): Promise<void> {
    if (await this.page.locator('#pages-dock.open').count() === 0) await this.tool('b');
    await expect(this.page.locator('#pages-tray')).toBeVisible();
  }

  /** Новая страница — плитка «+» в конце списка страниц. */
  async addPage(): Promise<void> {
    await this.openPages();
    const before = (await this.state()).project.pages.length;
    await this.page.locator('#pages-list .page-add').click();
    await expect.poll(async () => (await this.state()).project.pages.length).toBe(before + 1);
  }

  /** Дождаться конца CSS-переходов и анимаций (подъём кнопки, появление карточек, смена страницы). */
  async settled(): Promise<void> {
    // бесконечные (мигающий курсор в выделенной фигуре) не ждём
    await this.page.waitForFunction(() => document.getAnimations()
      .every(a => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity));
  }

  /** Дождаться автосохранения в localStorage. */
  async saved(): Promise<void> {
    await expect.poll(async () => (await this.state()).dirty).toBe(false);
  }
}

const GRID_LABELS: Record<string, string> = { none: 'Без фона', dots: 'Точки', square: 'Клетка', coord: 'Координатная плоскость' };

/** Кнопка по подсказке: title переносится в data-tip при первом наведении. */
/** Завершить знакомство со стандартным набором инструментов. */
export async function continueOnboarding(page: Page): Promise<void> {
  await page.locator('.ob-continue').click();
  const subjects = page.locator('#onboarding[data-step="3"] .ob-subject-continue');
  if (await subjects.count()) await subjects.click();
  const create = page.locator('.ob-step4 .ob-create');
  if (await create.count()) await create.click();
}

/** «Новый проект» на домашней и «Создать» в окне «Создать проект» (имена — по умолчанию). */
export async function newProject(page: Page): Promise<void> {
  await page.locator('#home .new-project').click();
  await page.locator('#project-dialog .pd-create').click();
}

export function byTip(scope: Page | Locator, tip: string): Locator {
  return scope.locator(`[title="${tip}"], [data-tip="${tip}"]`);
}

export const test = base.extend<{ board: Board; initialTool: 'pen' | 'select' | null; analyticsPrompt: boolean; toolbarPresets: number }>({
  initialTool: ['pen', { option: true }],
  analyticsPrompt: [false, { option: true }],
  toolbarPresets: [0, { option: true }],
  // auto: страница открыта в каждом тесте, даже если он работает только с page
  board: [async ({ page, initialTool, analyticsPrompt, toolbarPresets }, use) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(String(e)));
    const board = new Board(page);
    if (toolbarPresets) {
      await page.addInitScript(config => {
        if (!localStorage.getItem('doska.toolbar')) localStorage.setItem('doska.toolbar', JSON.stringify(config));
      }, {
        presets: toolbarPresets,
        items: [
          { type: 'tool', id: 'select' },
          { type: 'group', id: 'draw', name: 'Рисование', tools: ['pen', 'highlighter', 'eraser', 'partEraser'] },
          ...['text', 'stikyNote', 'spread', 'table'].map(id => ({ type: 'tool', id })),
          { type: 'group', id: 'shapes', name: 'Фигуры', tools: ['rect', 'ellipse', 'triangle', 'line', 'arrow', 'poly'] },
          { type: 'group', id: 'pointer', name: 'Указка', tools: ['laser', 'fadePen', 'flash'] },
          { type: 'group', id: 'solids', name: 'Стереометрия', tools: ['cube', 'box', 'prism', 'pyramid', 'truncPyramid', 'cylinder', 'cone', 'truncCone', 'sphere'] },
          ...['handwrittenMath', 'comment', 'reactionStamp'].map(id => ({ type: 'tool', id })),
        ],
      });
    }
    await board.open('/', initialTool, analyticsPrompt);
    await use(board);
    expect(errors, 'ошибки JS на странице').toEqual([]);
  }, { auto: true }],
});

export { expect };

/**
 * Выпадающий список на пружинах (src/spring-select.ts): открыть кнопку trigger и выбрать пункт value.
 * verify: false — не ждать нового значения на кнопке: пункт-действие («Отозвать приглашение») значение не меняет,
 * а сервер может отказать (лимит редакторов) — тогда кнопка вернётся к прежнему.
 */
export async function pickOption(page: Page, trigger: Locator, value: string, opts: { verify?: boolean } = {}): Promise<void> {
  await trigger.click();
  const menu = page.locator(`[role="listbox"]#${await trigger.getAttribute('aria-controls')}`);
  await menu.locator(`[role="option"][data-value="${value}"]`).click();
  if (opts.verify !== false) await expect(trigger).toHaveAttribute('data-value', value);
}
