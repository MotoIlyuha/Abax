#!/usr/bin/env node
// Конвейер автосъёмки промоматериалов Abax: карточки для README и лендинга плюс Hero-ролик.
//
//   npm run promo:capture                # всё: карточки, ролик, README-кадры
//   ABAX_PROMO_ONLY=stills npm run promo:capture
//   ABAX_PROMO_ONLY=video npm run promo:capture
//
// Всё, что попадает в кадр, снимается с настоящего интерфейса: доска открывается в Chromium,
// совместная работа идёт через реальный хаб electron/share.cjs, курсор ученика — через WebSocket.
// Сырые файлы складываются в /tmp/abax-promo, готовые — в docs/promo.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { OUT_DIR, RAW_DIR, REPO_ROOT, TMP_ROOT, wanted } from './lib/env.mjs';
import { launchBrowser } from './lib/session.mjs';
import { composeCard } from './lib/frame.mjs';
import { shotCatalog, shotCollab, shotHero } from './lib/shots.mjs';
import { VIDEO, exportHero, recordHero } from './lib/video.mjs';
import { sizeOf } from './lib/encode.mjs';
import { sceneProject, collabProject, catalogProjects } from './lib/boards.mjs';
import { startRoom } from './lib/room.mjs';
import { GuestCursor } from './lib/room.mjs';

const THEMES = (process.env.ABAX_PROMO_THEME ?? 'light,dark').split(',').filter(Boolean);
// какие карточки снимать: ABAX_PROMO_SCENE=hero,collab,catalog (по умолчанию все)
const SCENES = (process.env.ABAX_PROMO_SCENE ?? 'hero,collab,catalog').split(',').filter(Boolean);
const report = [];

function ensureBuild() {
  const index = path.join(REPO_ROOT, 'dist', 'index.html');
  try {
    execFileSync('test', ['-f', index]);
    return false;
  } catch {
    console.log('· сборка клиента: npx vite build');
    execFileSync('npx', ['vite', 'build'], { cwd: REPO_ROOT, stdio: 'inherit' });
    return true;
  }
}

function kb(file) {
  return Math.round(sizeOf(file) / 1024);
}

async function main() {
  for (const dir of [TMP_ROOT, RAW_DIR, OUT_DIR]) mkdirSync(dir, { recursive: true });
  ensureBuild();
  const browser = await launchBrowser();

  try {
    if (wanted('stills')) {
      for (const theme of THEMES) {
        const hero = SCENES.includes('hero') ? await shotHero(browser, { theme }) : null;
        const collab = SCENES.includes('collab') ? await shotCollab(browser, { theme }) : null;
        const catalog = SCENES.includes('catalog') ? await shotCatalog(browser, { theme }) : null;
        const cards = [
          ['promo-hero', hero],
          ['promo-collab', collab],
          ['promo-catalog', catalog],
        ];
        for (const [name, shot] of cards) {
          if (!shot) continue;
          const out = path.join(OUT_DIR, `${name}-${theme}.png`);
          await composeCard(browser, { shot, theme, out });
          report.push({ file: out, size: sizeOf(out) });
          console.log(`✓ ${path.basename(out)} — ${kb(out)} КБ`);
        }
        // кадры для README: та же композиция, но 830 px по ширине (2× → 1660)
        for (const [name, shot] of [['readme-hero', hero], ['readme-collab', collab]]) {
          if (!shot) continue;
          const out = path.join(OUT_DIR, `${name}-${theme}.png`);
          await composeCard(browser, { shot, theme, out, width: 830, height: 560, pad: 55 });
          report.push({ file: out, size: sizeOf(out) });
          console.log(`✓ ${path.basename(out)} — ${kb(out)} КБ`);
        }
      }
    }

    if (wanted('video')) {
      for (const theme of THEMES) {
        const project = await sceneProject({
          theme,
          viewport: { width: 1280, height: 720 },
          params: { a: VIDEO.param.from, duration: VIDEO.param.duration, mode: VIDEO.param.mode },
        });
        const { server } = await startRoom({ project });
        const guest = new GuestCursor({ server, name: 'Алина', cursorId: theme === 'dark' ? 'mint' : 'coral' });
        try {
          const { listFile, duration } = await recordHero({
            browser,
            theme,
            baseUrl: `http://127.0.0.1:${server.port}/`,
            server,
            project,
            guest,
          });
          const result = exportHero({ theme, listFile, duration });
          for (const { file, size } of result.files) {
            report.push({ file, size });
            console.log(`✓ ${path.basename(file)} — ${Math.round(size / 1024)} КБ`);
          }
          console.log(`  mp4 ${result.probe.width}×${result.probe.height}, ${result.probe.duration?.toFixed(2)} с`);
        } finally {
          guest.close();
          await server.close();
        }
      }
    }
  } finally {
    await browser.close();
  }

  const manifest = report
    .map(({ file, size }) => `| ${path.basename(file)} | ${kb(file)} КБ |`)
    .join('\n');
  writeFileSync(path.join(TMP_ROOT, 'manifest.md'), manifest + '\n');
  console.log('\n' + manifest);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
