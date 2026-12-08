// Окружение съёмки промо: где взять Chromium, ffmpeg и ffprobe.
// По умолчанию всё берётся из штатной установки проекта (Playwright + системный ffmpeg).
// Переменные окружения (нужны только в нестандартной среде, например в песочнице):
//   ABAX_CHROMIUM      полный путь к исполняемому файлу Chromium
//   ABAX_FFMPEG        полный путь к ffmpeg
//   ABAX_FFPROBE       полный путь к ffprobe
//   ABAX_LD_LIBRARY_PATH  каталог с libnss3/libnspr4 для Chromium (если система их не находит)
//   ABAX_LD_PRELOAD       библиотека-заглушка, подгружаемая до Chromium
//   ABAX_PROMO_TMP     каталог сырых файлов (по умолчанию /tmp/abax-promo)
//   ABAX_PROMO_OUT     куда складывать готовые файлы (по умолчанию docs/promo в репозитории):
//                      тяжёлые кадры для лендинга удобно писать сразу в каталог деплоя
//   ABAX_PROMO_ONLY    какие артефакты снимать: all | stills | video (по умолчанию all)
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

export const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', '..');
export const TMP_ROOT = process.env.ABAX_PROMO_TMP || '/tmp/abax-promo';
export const OUT_DIR = process.env.ABAX_PROMO_OUT || path.join(REPO_ROOT, 'docs', 'promo');
export const CACHE_DIR = path.join(TMP_ROOT, 'cache');
export const RAW_DIR = path.join(TMP_ROOT, 'raw');
export const QC_DIR = path.join(TMP_ROOT, 'qc');

function firstExisting(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.includes('/') ? existsSync(candidate) : true) return candidate;
  }
  return null;
}

function fromPath(binary) {
  try {
    return execFileSync('command', ['-v', binary], { shell: '/bin/sh', encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

/** Исполняемый файл Chromium: свой путь, затем сборка Playwright. */
export function chromiumPath() {
  if (process.env.ABAX_CHROMIUM) return process.env.ABAX_CHROMIUM;
  try {
    const { chromium } = require('playwright-core');
    const bundled = chromium.executablePath();
    if (bundled && existsSync(bundled)) return bundled;
  } catch {
    /* сборка браузера не установлена */
  }
  throw new Error(
    'Не найден Chromium. Установите браузеры Playwright (npx playwright install chromium) или задайте ABAX_CHROMIUM.',
  );
}

export function ffmpegPath() {
  const direct = firstExisting([process.env.ABAX_FFMPEG, fromPath('ffmpeg')]);
  if (direct) return direct;
  try {
    return require('@ffmpeg-installer/ffmpeg').path;
  } catch {
    throw new Error('Не найден ffmpeg. Установите его в систему или задайте ABAX_FFMPEG.');
  }
}

export function ffprobePath() {
  const direct = firstExisting([process.env.ABAX_FFPROBE, fromPath('ffprobe')]);
  if (direct) return direct;
  try {
    return require('@ffprobe-installer/ffprobe').path;
  } catch {
    return null;
  }
}

/** Аргументы Chromium: детерминированная отрисовка шрифтов и canvas без GPU. */
export function browserArgs() {
  return [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--font-render-hinting=none',
    '--force-color-profile=srgb',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--hide-scrollbars',
    '--mute-audio',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--disable-features=Translate,AudioServiceOutOfProcess',
  ];
}

/** Дополнительные переменные окружения браузера (в обычной среде пусто). */
export function browserEnv() {
  const env = { ...process.env };
  if (process.env.ABAX_LD_LIBRARY_PATH) env.LD_LIBRARY_PATH = process.env.ABAX_LD_LIBRARY_PATH;
  if (process.env.ABAX_LD_PRELOAD) env.LD_PRELOAD = process.env.ABAX_LD_PRELOAD;
  return env;
}

export function wanted(kind) {
  const only = process.env.ABAX_PROMO_ONLY || 'all';
  return only === 'all' || only === kind;
}
