// Статичные кадры: каждая карточка снимается с настоящей доски (1440×900, deviceScaleFactor 2).
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { RAW_DIR } from './env.mjs';
import {
  boardReady,
  closeShareDialog,
  planeScenePoint,
  readState,
  releaseRemoteCursors,
  seedContext,
  setCamera,
  settle,
  waitNoToasts,
} from './session.mjs';
import { GuestCursor, exposeDesktopApi, startRoom } from './room.mjs';
import { catalogProjects, collabProject, sceneProject } from './boards.mjs';
import { OUT_DIR } from './env.mjs';

export const STILL = { width: 1440, height: 900, dsf: 2 };

/**
 * Открывает доску в настоящей комнате: автор — страница, участник — WebSocket-гость хаба.
 * Всё, что попадает в кадр, нарисовано приложением.
 */
export async function withBoard(browser, { project, extraProjects = [], theme, guestName = 'Алина', guestCursor, run }) {
  const { server } = await startRoom({ project });
  const context = await browser.newContext({
    viewport: { width: STILL.width, height: STILL.height },
    deviceScaleFactor: STILL.dsf,
    colorScheme: theme === 'dark' ? 'dark' : 'light',
  });
  const page = await context.newPage();
  await exposeDesktopApi(page, server, { projects: [project, ...extraProjects] });
  await seedContext(context, {
    project,
    extraProjects,
    name: 'Илья',
    cursorId: 'default',
  });
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await boardReady(page);
  await setCamera(page, { x: 0, y: 0, zoom: 1 });

  await page.locator('#btn-share').click();
  await page.waitForTimeout(360);
  await page.locator('#share-dialog button', { hasText: 'Включить совместную работу' }).click();
  await page.waitForTimeout(700);
  await closeShareDialog(page);

  const guest = new GuestCursor({ server, name: guestName, cursorId: guestCursor ?? (theme === 'dark' ? 'mint' : 'coral') });
  await guest.connect();
  try {
    return await run({ page, guest, server });
  } finally {
    guest.close();
    await context.close();
    await server.close();
  }
}

function shotPath(name, theme) {
  const dir = path.join(RAW_DIR, 'stills');
  mkdirSync(dir, { recursive: true });
  return path.join(dir, `${name}-${theme}.png`);
}

/** Флагманский кадр: график с пересечениями, формулы, стереометрия и курсор ученика. */
export async function shotHero(browser, { theme }) {
  const project = await sceneProject({ theme, viewport: STILL });
  const file = shotPath('hero', theme);
  await withBoard(browser, {
    project,
    theme,
    run: async ({ page, guest }) => {
      const state = await readState(page);
      const plane = await page.evaluate(() => JSON.parse(JSON.stringify(window.__doska.state.board.elements.find((e) => e.type === 'coordinatePlane'))));
      const crossing = planeScenePoint(plane, 4.26, 5.26);
      guest.send(1100, 620);
      await page.mouse.move(1240, 830);
      await waitNoToasts(page);
      await guest.moveTo({ x: crossing.x + 10, y: crossing.y + 34 }, { duration: 600 });
      await releaseRemoteCursors(page);
      await guest.hold(300);
      await settle(page, 4);
      await page.screenshot({ path: file });
      return state;
    },
  });
  return file;
}

/** Совместная работа: доска с обсуждением объекта и курсором ученика. */
export async function shotCollab(browser, { theme }) {
  const project = await collabProject({ theme, viewport: STILL });
  const file = shotPath('collab', theme);
  await withBoard(browser, {
    project,
    theme,
    run: async ({ page, guest }) => {
      guest.send(400, 300);
      await page.mouse.move(1240, 830);
      await waitNoToasts(page);
      // открываем обсуждение заметки: настоящая карточка комментария поверх доски
      const comment = page.locator('.an-comment').first();
      if (await comment.count()) await comment.click({ force: true }).catch(() => {});
      await page.waitForTimeout(600);
      // курсор ученицы — у вершины мини-графика внизу доски, вдали от карточки обсуждения
      await guest.moveTo({ x: 1046, y: 792 }, { duration: 700 });
      await releaseRemoteCursors(page);
      await guest.hold(320);
      await settle(page, 4);
      await page.screenshot({ path: file });
    },
  });
  return file;
}

/**
 * Каталог проектов на домашней странице. Внутри всегда светлая тема: превью проектов
 * и примеры досок светлые, поэтому тёмной остаётся только студийная рамка карточки —
 * в кадре нет смеси тёмных превью со светлыми.
 */
export async function shotCatalog(browser, { theme }) {
  const appTheme = 'light';
  const projects = await catalogProjects({ theme: appTheme });
  const file = shotPath('catalog', theme);
  await withBoard(browser, {
    project: projects[0],
    extraProjects: projects.slice(1),
    theme: appTheme,
    run: async ({ page, guest }) => {
      guest.send(300, 300);
      await page.locator('#btn-home').click();
      await page.locator('#main-menu [data-action="home"]').click();
      await page.waitForTimeout(1500);
      await page.evaluate(() => document.activeElement?.blur?.());
      await waitNoToasts(page);
      await page.mouse.move(1260, 840);
      await page.waitForTimeout(400);
      await page.screenshot({ path: file });
    },
  });
  return file;
}

export { OUT_DIR };
