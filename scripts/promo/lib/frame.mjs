// Оформление кадра: сырой скриншот 2× кладётся в студийную рамку scripts/promo/frame.html.
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from './env.mjs';

const FRAME = path.join(REPO_ROOT, 'scripts', 'promo', 'frame.html');

/** Собирает карточку: тема задаёт подложку, размеры — сетку (рамка остаётся кратной 2×). */
export async function composeCard(browser, { shot, theme, out, width = 1600, height = 1060, pad = 80 }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const query = new URLSearchParams({
    shot: pathToFileURL(shot).href,
    theme,
    w: String(width),
    h: String(height),
    pad: String(pad),
  });
  await page.goto(`${pathToFileURL(FRAME).href}?${query.toString()}`);
  await page.waitForFunction(() => {
    const img = document.getElementById('shot');
    return img && img.complete && img.naturalWidth > 0;
  });
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
    await document.getElementById('shot').decode?.();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  mkdirSync(path.dirname(out), { recursive: true });
  await page.screenshot({ path: out });
  await context.close();
  return out;
}
