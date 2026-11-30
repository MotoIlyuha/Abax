import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import pack from '../src/math/model-pack.json' with { type: 'json' };

const dir = resolve(process.argv[2] || 'public/math-model', pack.revision);

for (const file of pack.files) {
  const target = resolve(dir, file.path);
  await mkdir(resolve(target, '..'), { recursive: true });
  const existing = await readFile(target).catch(() => null);
  if (existing?.length === file.size && createHash('sha256').update(existing).digest('hex') === file.sha256) continue;
  const temporary = target + '.download';
  const response = await fetch(new URL(file.path, pack.source), { signal: AbortSignal.timeout(300_000) });
  if (!response.ok || !response.body) throw new Error(`Ошибка загрузки ${file.path}: ${response.status}`);
  const hash = createHash('sha256');
  let size = 0;
  try {
    const verify = new Transform({
      transform(chunk, _encoding, done) {
        size += chunk.length;
        hash.update(chunk);
        if (size > file.size) done(new Error(`Неверный размер ${file.path}`));
        else done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), verify, createWriteStream(temporary));
    if (size !== file.size || hash.digest('hex') !== file.sha256) throw new Error(`Неверная сумма ${file.path}`);
    await rename(temporary, target);
    console.log(`Готово: ${file.path}`);
  } finally {
    await rm(temporary, { force: true });
  }
}

await copyFile(new URL('../src/math/LICENSE-UniMERNet.txt', import.meta.url), resolve(dir, 'LICENSE.txt'));
