// Режиссура Hero-ролика: живая сцена на доске, реальный хаб совместной работы и таймлайн на 13 секунд.
// Первый и последний кадры совпадают: ролик зацикливается без рывка.
import path from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { OUT_DIR, RAW_DIR, QC_DIR, ffmpegPath, wanted } from './env.mjs';
import {
  boardReady,
  paramFieldValue,
  releaseRemoteCursors,
  remoteCursor,
  seedContext,
  setCamera,
  settle,
  waitNoToasts,
} from './session.mjs';
import { GuestCursor, exposeDesktopApi, startRoom } from './room.mjs';
import { sceneProject } from './boards.mjs';
import { Timeline, clipDuration, loopTrim, startScreencast, writeConcatFile } from './record.mjs';
import { poster, probe, qcFrames, sizeOf, toGif, toMp4, toWebm, toWebp } from './encode.mjs';

export const VIDEO = {
  width: 1280,
  height: 720,
  fps: 30,
  seconds: 13,
  // размах параметра a: от 0.4 до 1.3 за 4.2 с, затем обратно; к концу ролика он снова на 0.4
  param: { from: 0.4, to: 1.3, duration: 4.2 },
};

/** Отметка хронометража: ABAX_PROMO_DEBUG=1 показывает, где расходуется время режиссуры. */
function mark(label, timeline) {
  if (process.env.ABAX_PROMO_DEBUG) console.log(`    · ${label}: ${timeline.elapsed.toFixed(2)} с`);
}

/** Точка сцены по координатам графика. */
function graphPoint(plane, mx, my) {
  const s = plane.settings;
  return { x: plane.x + s.originX + mx * s.scaleX, y: plane.y + s.originY - my * s.scaleY };
}

/** Где окажется точка пересечения прямой y=x+1 и параболы y=ax²-2 при данном a. */
function crossing(a, side = 1) {
  const x = (1 + side * Math.sqrt(1 + 12 * a)) / (2 * a);
  return { x, y: x + 1 };
}

/**
 * Снимает ролик для темы и возвращает список созданных файлов.
 * Длинный «нулевой» участок с открытием панели и запуском параметра вырезан по времени:
 * панель живёт в кадре меньше полутора секунд, а график остаётся открытым.
 */
export async function recordHero({ browser, theme, baseUrl, server, project, guest }) {
  const context = await browser.newContext({
    viewport: { width: VIDEO.width, height: VIDEO.height },
    deviceScaleFactor: 1,
    colorScheme: theme === 'dark' ? 'dark' : 'light',
    // без этого раскрытие панели не попадает в кадры: анимация размера идёт мимо композитора
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await exposeDesktopApi(page, server, { projects: [project] });
  await seedContext(context, { project, name: 'Илья', cursorId: 'default' });
  await page.goto(baseUrl);
  await boardReady(page);
  await setCamera(page, { x: 0, y: 0, zoom: 1 });

  // окно «Поделиться» → совместная работа (как это делает преподаватель)
  await page.locator('#btn-share').click();
  await page.waitForTimeout(350);
  await page.locator('#share-dialog button', { hasText: 'Включить совместную работу' }).click();
  await page.waitForTimeout(700);
  const close = page.locator('#share-dialog .share-close');
  if (await close.isVisible().catch(() => false)) await close.click();
  await page.waitForTimeout(250);

  await guest.connect();
  // без этого курсор ученика замирает, пока анимируется параметр (см. releaseRemoteCursors)
  await releaseRemoteCursors(page);
  await waitNoToasts(page);
  const teacherRest = { x: 1150, y: 612 };
  const guestRest = { x: 1096, y: 470 };
  await page.mouse.move(teacherRest.x, teacherRest.y);
  guest.send(guestRest.x, guestRest.y);
  await page.waitForTimeout(500);

  const state = await page.evaluate(() => ({
    plane: JSON.parse(JSON.stringify(window.__doska.state.board.elements.find((e) => e.type === 'coordinatePlane'))),
  }));
  const plane = state.plane;
  const formulaSpot = { x: plane.x * 0 + 852, y: 232 };
  let pointer = { ...teacherRest };
  const crossingAtMax = graphPoint(plane, crossing(1.3).x, crossing(1.3).y);

  const framesDir = path.join(RAW_DIR, `frames-${theme}`);
  mkdirSync(framesDir, { recursive: true });
  const recorder = await startScreencast(page, framesDir, { width: VIDEO.width, height: VIDEO.height });
  const timeline = new Timeline();

  // ----- 0.0-1.8: сцена готова, курсор ученика идёт к формуле
  timeline.start();
  await timeline.at(0.15);
  await settle(page, 2);
  await guest.moveTo(formulaSpot, { duration: 800, from: guestRest });
  await releaseRemoteCursors(page);
  await guest.hold(400);

  // ----- 1.9-4.2: преподаватель открывает «Графики» и запускает анимацию параметра.
  // Панель морфится ~0.7 с, поэтому ждём её готовности, а не фиксированное время:
  // в кадре панель живёт меньше полутора секунд.
  await timeline.at(1.5);
  const planeCenter = { x: plane.x + plane.w / 2, y: plane.y + plane.h - 40 };
  pointer = await smoothTo(page, pointer, planeCenter, 420);
  await page.waitForTimeout(120);
  const trigger = page.locator('.plane-graph-trigger');
  const triggerBox = await trigger.boundingBox();
  pointer = await smoothTo(page, pointer, { x: triggerBox.x + 16, y: triggerBox.y + 16 }, 320);
  await page.waitForTimeout(90);
  mark('курсор на «Графики»', timeline);
  await trigger.click();
  const panel = page.locator('#coordinate-plane-graphs');
  await panel.waitFor({ state: 'visible', timeout: 4000 });
  await page.waitForFunction(
    () => {
      const node = document.getElementById('coordinate-plane-graphs');
      if (!node) return false;
      return node.getBoundingClientRect().width > 400 && Number(getComputedStyle(node).opacity) > 0.9;
    },
    null,
    { timeout: 4000 },
  );
  mark('панель раскрыта', timeline);
  // панель держим в кадре чуть дольше кадра композитора: иначе Chromium не успевает её показать
  await page.waitForTimeout(1000);
  const play = page.getByRole('dialog', { name: 'Графики', exact: true }).getByRole('button', {
    name: /Запустить анимацию/,
  });
  const playBox = await play.first().boundingBox();
  pointer = await smoothTo(page, pointer, { x: playBox.x + 15, y: playBox.y + 15 }, 250);
  await page.waitForTimeout(60);
  // ученица тоже у панели: параметр запускают при ней, поэтому в кадре есть курсор
  await guest.moveTo({ x: playBox.x + 16, y: playBox.y + 16 }, { duration: 620 });
  const startedAt = await startParamAnimation(page, play, timeline);
  mark('анимация запущена', timeline);
  await page.waitForTimeout(140);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(160);

  if (process.env.ABAX_PROMO_DEBUG) {
    const probe = await page.evaluate(() => {
      const plane = window.__doska.state.board.elements.find((e) => e.type === 'coordinatePlane');
      return {
        ids: (plane.graphs ?? []).map((g) => g.id),
        sp: plane.significantPoints ? Object.keys(plane.significantPoints) : null,
        spGraphs: plane.significantPoints?.graphs ? Object.keys(plane.significantPoints.graphs) : null,
      };
    });
    console.log('    проба состояния на ходу:', JSON.stringify(probe));
  }

  // ----- дальше: панель уехала, преподаватель возвращается на свободное место
  pointer = await smoothTo(page, pointer, teacherRest, 560);

  // параметр доходит до 1.3 через duration после фактического старта: к этому мгновению
  // ученик и подъезжает к новой точке пересечения
  const topAt = startedAt + VIDEO.param.duration;
  await holdUntil(guest, timeline, Math.max(timeline.elapsed + 0.3, topAt - 1.85));
  mark('старт к точке (ready ' + guest.socket?.readyState + ', DOM ' + (await remoteCursor(page)) + ')', timeline);
  await guest.moveTo(crossingAtMax, { duration: 1700 });
  await releaseRemoteCursors(page);
  mark('у точки (DOM ' + (await remoteCursor(page)) + ')', timeline);
  if (process.env.ABAX_PROMO_DEBUG) {
    await page.screenshot({ path: path.join(RAW_DIR, `debug-point-${theme}.png`) });
    const all = await page.evaluate(() => [...document.querySelectorAll('.remote-cursor')].map((el) => `${el.style.left} ${el.style.top} ${el.outerHTML.length}`));
    console.log('    все remote-cursor:', JSON.stringify(all));
  }
  await guest.hold(450);

  // ----- параметр возвращается к 0.4, курсор ученика уходит на спокойную позицию
  await timeline.at(topAt + 1.2);
  await guest.moveTo(guestRest, { duration: 1800 });
  await releaseRemoteCursors(page);
  mark('вернулся в покой', timeline);
  // пишем с запасом: точку зацикливания выбираем по картинке (loopTrim), а не по часам,
  // поэтому хвост ролика должен заходить за возврат параметра, иначе резать нечего
  const backAt = startedAt + 2 * VIDEO.param.duration;
  await holdUntil(guest, timeline, backAt + 3.2);
  await settle(page, 3);
  const planned = timeline.elapsed;
  const frames = await recorder.stop();
  await context.close();

  const listFile = path.join(RAW_DIR, `concat-${theme}.txt`);
  writeConcatFile(frames, listFile);
  const cut = loopTrim(frames, listFile);
  if (cut < frames.length) {
    frames.length = cut;
    writeConcatFile(frames, listFile);
  }
  const duration = clipDuration(frames);
  console.log(`  хронометраж: план ${planned.toFixed(2)} с, кадров ${frames.length}, клип ${duration.toFixed(2)} с`);
  return { listFile, frames, duration };
}

/**
 * Нажимает «Запустить анимацию» и возвращает фактический момент старта по часам записи:
 * значение в панели растёт линейно, поэтому старт восстанавливается по одному замеру.
 * Так хронометраж не зависит от того, сколько кадров потратил браузер на сам клик.
 */
async function startParamAnimation(page, play, timeline) {
  const pressed = timeline.elapsed;
  await play.first().click({ force: true });
  const { from, to, duration } = VIDEO.param;
  for (let i = 0; i < 30; i += 1) {
    await page.waitForTimeout(60);
    const value = await paramFieldValue(page);
    if (value === null) continue;
    const passed = ((value - from) / (to - from)) * duration;
    // значение уже сдвинулось, значит анимация идёт и старт известен с точностью до шага опроса
    if (passed > 0.02) return Math.max(pressed, timeline.elapsed - passed);
  }
  return pressed;
}

/** Держим курсор ученика живым на месте, пока не наступит момент t. */
async function holdUntil(guest, timeline, t) {
  while (timeline.elapsed < t - 0.2) await guest.hold(320);
}

/**
 * Плавное движение аппаратного курсора: шаги отправляются без ожидания ответа (очередь CDP
 * догоняет сама), а пауза считается по абсолютному сроку от старта движения. Иначе обратная
 * связь с рендером съедает кадры и таймлайн уезжает.
 */
async function smoothTo(page, start, to, duration) {
  const steps = Math.min(26, Math.max(6, Math.round(duration / 33)));
  const began = Date.now();
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const k = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    page.mouse.move(start.x + (to.x - start.x) * k, start.y + (to.y - start.y) * k).catch(() => {});
    if (i < steps) {
      const wait = began + (duration * i) / steps - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  await page.mouse.move(to.x, to.y).catch(() => {});
  return to;
}

/** Собирает mp4/webm/poster/gif из записанных кадров и складывает их в docs/promo. */
export function exportHero({ theme, listFile, duration }) {
  const name = `hero-${theme}`;
  const mp4 = path.join(OUT_DIR, `${name}.mp4`);
  const webm = path.join(OUT_DIR, `${name}.webm`);
  const posterFile = path.join(OUT_DIR, `${name}-poster.png`);
  toMp4(listFile, mp4, { crf: 21, preset: 'slow', fps: VIDEO.fps });
  toWebm(listFile, webm, { crf: 30, fps: VIDEO.fps });
  poster(mp4, posterFile);
  const gif = path.join(OUT_DIR, `readme-demo-${theme}.gif`);
  const webp = path.join(OUT_DIR, `readme-demo-${theme}.webp`);
  toGif(mp4, gif, { width: 960, fps: 15 });
  toWebp(mp4, webp, { width: 960, fps: 15 });
  const qc = qcFrames(mp4, path.join(QC_DIR, name), probe(mp4).duration ?? duration);
  return {
    theme,
    files: [mp4, webm, posterFile, gif, webp].map((file) => ({ file, size: sizeOf(file) })),
    probe: probe(mp4),
    qc,
  };
}

export { ffmpegPath, OUT_DIR, wanted };
