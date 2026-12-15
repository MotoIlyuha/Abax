import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');

describe('Изоляция модуля звонков и livekit-client от основного бандла доски', () => {
  it('основная точка входа доски (src/main.ts, src/app.ts, index.html) не импортирует src/calls и livekit-client', () => {
    const mainTs = readFileSync(resolve(ROOT, 'src/main.ts'), 'utf8');
    const appTs = readFileSync(resolve(ROOT, 'src/app.ts'), 'utf8');
    const indexHtml = readFileSync(resolve(ROOT, 'index.html'), 'utf8');

    for (const content of [mainTs, appTs, indexHtml]) {
      expect(content).not.toContain('livekit-client');
      expect(content).not.toContain('./calls');
      expect(content).not.toContain('src/calls');
      expect(content).not.toContain('/labs/calls');
    }
  });

  it('в собранном dist/index.html и его JS-чанках отсутствует livekit-client', () => {
    const distIndex = resolve(ROOT, 'dist/index.html');
    if (!existsSync(distIndex)) return;
    const html = readFileSync(distIndex, 'utf8');
    expect(html).not.toContain('livekit');

    const matches = [...html.matchAll(/assets\/([A-Za-z0-9_.-]+\.(?:js|mjs))/g)].map((m) => m[1]);
    expect(matches.length).toBeGreaterThan(0);
    for (const asset of matches) {
      const js = readFileSync(resolve(ROOT, 'dist/assets', asset), 'utf8');
      expect(js).not.toContain('livekit-client');
      expect(js).not.toContain('LiveKitClient');
      expect(js).not.toContain('RoomEvent.TrackSubscribed');
    }
  });
});
