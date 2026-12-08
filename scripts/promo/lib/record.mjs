// Запись ролика: кадры снимает сам Chromium (CDP Page.startScreencast), поэтому в кадр попадает
// ровно то, что нарисовала доска, вместе с движением курсоров. Время кадра берём из метаданных,
// чтобы после сборки движение шло с реальной скоростью, а не «на глазок».
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ffmpegPath, TMP_ROOT } from './env.mjs';
import { sleep } from './session.mjs';

export class Timeline {
  constructor() {
    this.started = 0;
  }

  start() {
    this.started = Date.now();
  }

  get elapsed() {
    return (Date.now() - this.started) / 1000;
  }

  /** Дождаться момента t (сек) от старта записи. */
  async at(t) {
    const wait = t * 1000 - (Date.now() - this.started);
    if (wait > 0) await sleep(wait);
  }
}

/**
 * Запись экрана в JPEG-кадры с метками времени.
 * Возвращает объект с frames (путь + длительность) и методом stop().
 */
export async function startScreencast(page, dir, { width = 1280, height = 720, quality = 92 } = {}) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const client = await page.context().newCDPSession(page);
  const frames = [];
  let pending = 0;
  let closed = false;

  client.on('Page.screencastFrame', async (event) => {
    const file = path.join(dir, `f${String(frames.length).padStart(5, '0')}.jpg`);
    try {
      writeFileSync(file, Buffer.from(event.data, 'base64'));
      frames.push({ file, ts: event.metadata.timestamp });
    } catch {
      /* кадр не записан — не повод падать */
    }
    pending -= 1;
    if (closed) return;
    try {
      await client.send('Page.screencastFrameAck', { sessionId: event.sessionId });
    } catch {
      /* сессия уже закрыта */
    }
  });

  await client.send('Page.startScreencast', {
    format: 'jpeg',
    quality,
    maxWidth: width,
    maxHeight: height,
    everyNthFrame: 1,
  });

  return {
    frames,
    get pending() {
      return pending;
    },
    async stop() {
      closed = true;
      try {
        await client.send('Page.stopScreencast');
      } catch {
        /* уже остановлено */
      }
      // даём последним кадрам дойти
      for (let i = 0; i < 40 && pending > 0; i += 1) await sleep(25);
      await sleep(120);
      await client.detach().catch(() => {});
      return frames;
    },
  };
}

/** Файл списка для concat-демуксера: длительность каждого кадра — до следующего. */
export function writeConcatFile(frames, file, { minFrame = 1 / 60, maxFrame = 2 } = {}) {
  const lines = ['ffconcat version 1.0'];
  frames.forEach((frame, i) => {
    const next = frames[i + 1];
    const raw = next ? next.ts - frame.ts : 1 / 30;
    const duration = Math.min(maxFrame, Math.max(minFrame, raw));
    lines.push(`file '${frame.file.replace(/'/g, "'\\''")}'`, `duration ${duration.toFixed(4)}`);
  });
  // последний файл повторяем: concat без этого теряет последний кадр
  if (frames.length) lines.push(`file '${frames.at(-1).file.replace(/'/g, "'\\''")}'`);
  writeFileSync(file, lines.join('\n') + '\n');
  return file;
}

/**
 * Точка зацикливания по картинке: покадрово смотрим одну строку пикселей вдоль оси X,
 * находим корень параболы и берём последний кадр, где он снова совпал с первым.
 * Так ролик обрезается ровно там, где параметр вернулся к исходному значению, независимо
 * от того, насколько браузер отстал с отрисовкой.
 */
export function loopTrim(frames, listFile, { x = 120, width = 240, y = 365, tolerance = 2, fromTime = 0 } = {}) {
  if (frames.length < 10) return frames.length;
  const raw = path.join(TMP_ROOT, 'row-gray.raw');
  execFileSync(ffmpegPath(), [
    '-v', 'error',
    '-f', 'concat', '-safe', '0', '-i', listFile,
    '-vf', `crop=w=${width}:h=4:x=${x}:y=${y},format=gray`,
    '-vsync', '0',
    '-f', 'rawvideo', '-pix_fmt', 'gray', '-y', raw,
  ], { stdio: 'ignore' });
  const data = readFileSync(raw);
  const stride = width * 4;
  // строка посередине среза — та самая горизонталь, где парабола пересекает ось X
  const roots = [];
  for (let i = 0; i * stride < data.length; i += 1) {
    const row = data.subarray(i * stride + 2 * width, i * stride + 3 * width);
    // фон строки — самое частое значение: тёмная тема даёт тёмный фон, светлая — светлый
    const histogram = new Array(256).fill(0);
    for (const value of row) histogram[value] += 1;
    const background = histogram.indexOf(Math.max(...histogram));
    let root = -1;
    for (let px = 0; px < width; px += 1) {
      if (Math.abs(row[px] - background) > 40) {
        root = x + px;
        break;
      }
    }
    roots.push(root);
  }
  const first = roots.find((root) => root > 0);
  if (!first) return frames.length;
  const peak = roots.reduce((best, root, i) => (root > roots[best] ? i : best), 0);
  // точку берём только после fromTime: до неё параметр тоже возвращается к исходному значению,
  // но панель ещё открыта и курсор не на месте — такой кадр не совпадёт с первым
  const firstTs = frames[0]?.ts ?? 0;
  for (let i = peak; i < roots.length; i += 1) {
    const root = roots[i];
    if (fromTime && frames[i] && frames[i].ts - firstTs < fromTime) continue;
    if (root > 0 && root <= first + tolerance) return Math.min(frames.length, i + 2);
  }
  return frames.length;
}

export function clipDuration(frames) {
  if (frames.length < 2) return 0;
  return frames.at(-1).ts - frames[0].ts;
}
