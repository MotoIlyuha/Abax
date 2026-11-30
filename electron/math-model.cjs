const { createHash } = require('node:crypto');
const { createWriteStream } = require('node:fs');
const { mkdir, readFile, stat, rename, rm } = require('node:fs/promises');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { app, ipcMain } = require('electron');
const pack = require('../src/math/model-pack.json');

function targetFor(file) {
  return path.join(app.getPath('userData'), 'math-model', pack.revision, file.path);
}

const downloads = new Map();

async function downloadFile(file, target) {
  await mkdir(path.dirname(target), { recursive: true });
  const temp = target + '.download';
  try {
    const response = await fetch(new URL(file.path, pack.source), { signal: AbortSignal.timeout(300_000) });
    if (!response.ok || !response.body) throw new Error('Файл модели недоступен');
    let size = 0;
    const hash = createHash('sha256');
    await pipeline(Readable.fromWeb(response.body), new Transform({
      transform(chunk, _, done) {
        size += chunk.length;
        hash.update(chunk);
        if (size > file.size) done(new Error('Неверный размер файла модели'));
        else done(null, chunk);
      },
    }), createWriteStream(temp));
    if (size !== file.size || hash.digest('hex') !== file.sha256) throw new Error('Повреждён файл модели');
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}

function registerMathModel(isBoard) {
  ipcMain.handle('math-model:status', async (event) => {
    if (!isBoard(event)) return false;
    const records = await Promise.all(pack.files.map((file) => stat(targetFor(file)).catch(() => null)));
    return records.every((record, index) => record?.size === pack.files[index].size);
  });
  ipcMain.handle('math-model:file', async (event, index, download) => {
    if (!isBoard(event) || !Number.isInteger(index) || !pack.files[index]) throw new Error('Неизвестный файл модели');
    const file = pack.files[index];
    const target = targetFor(file);
    let contents = await readFile(target).catch(() => null);
    const valid = contents?.length === file.size && createHash('sha256').update(contents).digest('hex') === file.sha256;
    if (!valid) {
      if (download !== true) throw new Error('Файл модели недоступен');
      if (!downloads.has(index)) {
        downloads.set(index, downloadFile(file, target).finally(() => downloads.delete(index)));
      }
      await downloads.get(index);
      contents = await readFile(target);
    }
    return contents.buffer.slice(contents.byteOffset, contents.byteOffset + contents.byteLength);
  });
  ipcMain.handle('math-model:wasm', async (event) => {
    if (!isBoard(event)) throw new Error('Среда распознавания недоступна');
    const contents = await readFile(require.resolve('onnxruntime-web/ort-wasm-simd-threaded.wasm'));
    return contents.buffer.slice(contents.byteOffset, contents.byteOffset + contents.byteLength);
  });
}

module.exports = { registerMathModel };
