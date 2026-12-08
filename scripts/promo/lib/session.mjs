// Сессия съёмки: запуск Chromium, подложенный профиль и проект, ожидание полной отрисовки кадра,
// плавные движения курсора и камера доски.
import { createRequire } from 'node:module';
import { browserArgs, browserEnv, chromiumPath } from './env.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

export const FONT_WAIT = `
  (async () => {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    for (let i = 0; i < 3; i++) await new Promise(r => requestAnimationFrame(() => r()));
  })()
`;

/** Кубическая плавность: медленный старт, разгон, мягкое торможение. */
export function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** Мягкий ход без резкого старта: смесь кубики и синуса, приятнее для глаза на коротких отрезках. */
export function easeInOutQuint(t) {
  return t < 0.5 ? 16 * t ** 5 : 1 - Math.pow(-2 * t + 2, 5) / 2;
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function launchBrowser() {
  return chromium.launch({
    executablePath: chromiumPath(),
    args: browserArgs(),
    env: browserEnv(),
    headless: true,
  });
}

/**
 * Профиль и проект кладутся до загрузки страницы: знакомство пройдено, подсказки выключены,
 * инструменты уже открыты, лишние тосты не появляются.
 */
export async function seedContext(context, { project, extraProjects = [], name, cursorId, tips = true }) {
  await context.addInitScript(
    ({ project, extraProjects, name, cursorId, tips }) => {
      const set = (key, value) => localStorage.setItem(key, JSON.stringify(value));
      set('doska.profile', { name, cursorId, onboarded: true, updatedAt: 1 });
      localStorage.setItem('abax.analytics-consent', 'rejected');
      // лимиты тарифа в промо не показываем: это настройка «Экспериментальных»
      localStorage.setItem('doska.enforceLimits', '0');
      if (tips) localStorage.setItem('abax.tips-disabled', '1');
      set('doska.professional-tools.', {
        preferences: { subjects: ['math'], tools: ['coordinate-plane'] },
        pending: false,
      });
      set('doska.settings', { toolbarPos: 'left', toolbarFloat: null, grid: 'none' });
      const all = [project, ...extraProjects];
      set(
        'doska.projects',
        all.map((p, i) => ({ id: p.id, name: p.name, createdAt: 1, updatedAt: 10 - i, pageCount: p.pages.length })),
      );
      for (const p of all) localStorage.setItem('doska.p.' + p.id, JSON.stringify(p));
      set('doska.last', { pid: project.id, pageId: project.pages[0].id });
    },
    { project, extraProjects, name, cursorId, tips },
  );
}

/** Канва доски рисует кадр в requestAnimationFrame: ждём шрифты, кадры и спокойную камеру. */
export async function boardReady(page) {
  await page.waitForFunction(() => !!(window).__doska, null, { timeout: 30000 });
  await page.waitForFunction(
    () => {
      const startup = document.getElementById('startup');
      return !startup || startup.hidden || getComputedStyle(startup).display === 'none';
    },
    null,
    { timeout: 30000 },
  );
  await page.evaluate(FONT_WAIT);
  await settle(page);
}

/** Дождаться, пока доска не перерисовывается и анимации замерли. */
export async function settle(page, extraFrames = 3) {
  await page.evaluate(
    (frames) =>
      new Promise((resolve) => {
        let left = frames;
        const step = () => {
          left -= 1;
          if (left <= 0) resolve(null);
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    extraFrames,
  );
}

/** Камера доски: 1:1 к пикселям окна (zoom 1, сдвиг 0) или подогнанная под сцену. */
export async function setCamera(page, camera) {
  await page.evaluate((camera) => {
    const api = window.__doska;
    api.state.camera.x = camera.x;
    api.state.camera.y = camera.y;
    api.state.camera.zoom = camera.zoom;
    api.requestRender();
  }, camera);
  await settle(page, 2);
}

export async function readState(page) {
  return page.evaluate(() => {
    const s = window.__doska.state;
    return {
      camera: { ...s.camera },
      pageId: s.pageId,
      projectId: s.project.id,
      selection: [...s.selection],
      tool: s.tool,
      view: s.view,
      collabRole: s.collabRole ?? null,
      elements: s.board.elements.map((e) => ({ id: e.id, type: e.type, x: e.x, y: e.y, w: e.w, h: e.h })),
    };
  });
}

export async function canvasBox(page) {
  return page.locator('#board').boundingBox();
}

/** Экранная точка по координатам сцены (без обращения к boundingBox на каждом шаге). */
export async function screenPoint(page, point, box) {
  const state = await page.evaluate(() => ({ ...window.__doska.state.camera }));
  const rect = box ?? (await canvasBox(page));
  return {
    x: rect.x + (point.x - state.x) * state.zoom,
    y: rect.y + (point.y - state.y) * state.zoom,
  };
}

/**
 * Плавное движение аппаратного курсора к точке сцены: кубический easing, шаг ~16 мс.
 * Никаких телепортаций: даже короткий отрезок проходит через промежуточные кадры.
 */
export async function smoothMove(page, to, { duration = 600, from = null, steps = 0, easing = easeInOutCubic, box } = {}) {
  const start = from ?? (await page.evaluate(() => {
    const p = window.__doskaPointer ?? null;
    return p;
  }));
  const target = await screenPoint(page, to, box);
  const begin = start ?? target;
  const count = steps || Math.max(6, Math.round(duration / 16));
  for (let i = 1; i <= count; i += 1) {
    const k = easing(i / count);
    await page.mouse.move(begin.x + (target.x - begin.x) * k, begin.y + (target.y - begin.y) * k);
    if (i < count) await sleep(duration / count);
  }
  await page.evaluate((p) => {
    window.__doskaPointer = p;
  }, target);
  return target;
}

/** Телепорт без показа: ставим курсор в точку, пока идёт подготовка кадра. */
export async function placePointer(page, to, box) {
  const target = await screenPoint(page, to, box);
  await page.mouse.move(target.x, target.y);
  await page.evaluate((p) => {
    window.__doskaPointer = p;
  }, target);
  return target;
}

/** Точка графика в координатах сцены: (mx, my) на плоскости → пиксели доски. */
export function planeScenePoint(plane, mx, my) {
  const settings = plane.settings;
  return {
    x: plane.x + settings.originX + mx * settings.scaleX,
    y: plane.y + settings.originY - my * settings.scaleY,
  };
}

/** Дождаться, пока уедут все всплывающие уведомления (тосты о подключении и т.п.). */
/**
 * Значение параметра, нарисованное на доске: считаем левый корень параболы y = ax² - 2
 * по пикселям холста на оси X. Нужно, чтобы вести съёмку по реальной анимации, а не по часам.
 */
export async function renderedParam(page) {
  return page.evaluate(() => {
    const cv = document.getElementById('board');
    const plane = window.__doska.state.board.elements.find((el) => el.type === 'coordinatePlane');
    if (!cv || !plane?.settings) return null;
    const cam = window.__doska.state.camera;
    const dpr = cv.width / cv.clientWidth;
    const ox = (plane.x + plane.settings.originX - cam.x) * cam.zoom * dpr;
    const oy = (plane.y + plane.settings.originY - cam.y) * cam.zoom * dpr;
    const ctx = cv.getContext('2d');
    const span = Math.round(400 * dpr);
    const left = Math.max(0, Math.round(ox - span));
    const width = Math.min(cv.width - left, Math.round(span));
    const row = Math.round(oy);
    if (width <= 0 || row < 0 || row >= cv.height) return null;
    const data = ctx.getImageData(left, row, width, 1).data;
    for (let i = 0; i < width; i += 1) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      const a = data[i * 4 + 3];
      // кривая параболы — насыщенный синий (светлая и тёмная тема дают разные оттенки)
      if (a > 200 && b > 150 && b - r > 55 && b - g > 30) {
        const u = (ox - (left + i)) / dpr / cam.zoom / plane.settings.scaleX;
        return u > 0.2 ? Math.round((2 / (u * u)) * 1000) / 1000 : null;
      }
    }
    return null;
  });
}

/**
 * Обход дефекта отрисовки, найденного при съёмке: после работы с панелью «Графики» слой
 * удалённого курсора не перерисовывается при смене left/top и остаётся на старом месте.
 * Смена transform заставляет слой перерисоваться; позиция курсора при этом настоящая.
 */
/**
 * Найденный дефект отрисовки: у удалённого курсора CSS-переход left/top 40ms, и пока холст
 * доски перерисовывается (анимация параметра), композитор не докручивает переход — курсор
 * в кадре замирает на старом месте, хотя DOM уже в новой точке. Для съёмки отключаем переход
 * у слоя присутствия: позиции приходят с WebSocket каждые 30 мс, движение остаётся плавным.
 */
export async function releaseRemoteCursors(page) {
  await page.addStyleTag({
    content: '.remote-cursor { transition: none !important; }',
  });
}

/** Позиция удалённого курсора в DOM: нужна для сверки записи с состоянием интерфейса. */
export async function remoteCursor(page) {
  return page.evaluate(() => {
    const el = document.querySelector('.remote-cursor');
    return el ? `${el.style.left} ${el.style.top}` : 'нет';
  });
}

/** Значение параметра, которое показывает открытая панель «Графики» (число с запятой). */
export async function paramFieldValue(page) {
  const raw = await page.evaluate(() => document.querySelector('.plane-parameter-value input')?.value ?? null);
  if (!raw) return null;
  const value = Number(String(raw).replace(',', '.').replace(/\s/g, ''));
  return Number.isFinite(value) ? value : null;
}

export async function waitNoToasts(page, timeout = 12000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const count = await page.evaluate(
      () => document.querySelectorAll('#notify-stack [data-id]').length,
    );
    if (count === 0) return true;
    await sleep(200);
  }
  return false;
}

/** Закрыть окно «Поделиться», если оно осталось открытым. */
export async function closeShareDialog(page) {
  const close = page.locator('#share-dialog .share-close');
  if (await close.isVisible().catch(() => false)) await close.click();
  await sleep(250);
}
