const { createHash } = require('node:crypto');
const { createWriteStream } = require('node:fs');
const { readdir, mkdir, readFile, stat, rename, rm } = require('node:fs/promises');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { app, ipcMain } = require('electron');
const pack = require('../src/math/model-pack.json');

/** Совпадает с обычным WASM-файлом модели, но не с вариантами .jsep/.asyncify. */
const ORT_WASM_RE = /^ort-wasm-simd-threaded(?:-[A-Za-z0-9_-]+)?\.wasm$/;
const DEFAULT_ASSETS_DIR = path.join(__dirname, '..', 'dist', 'assets');

async function resolveMathModelWasmPath(assetsDir = DEFAULT_ASSETS_DIR) {
  const names = await readdir(assetsDir).catch(() => []);
  const match = names.find((name) => ORT_WASM_RE.test(name));
  if (match) return path.join(assetsDir, match);
  return require.resolve('onnxruntime-web/ort-wasm-simd-threaded.wasm');
}

function targetFor(file) {
  return path.join(app.getPath('userData'), 'math-model', pack.revision, file.path);
}

const downloads = new Map();

let removal;

function cancelDownloads() {
  const active = [...downloads.values()];
  for (const record of active) record.controller.abort();
  return Promise.allSettled(active.map(record => record.task));
}

async function downloadFile(file, target, signal) {
  await mkdir(path.dirname(target), { recursive: true });
  const temp = target + '.download';
  try {
    const response = await fetch(new URL(file.path, pack.source), { signal: AbortSignal.any([AbortSignal.timeout(300_000), signal]) });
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
    }), createWriteStream(temp), { signal });
    if (size !== file.size || hash.digest('hex') !== file.sha256) throw new Error('Повреждён файл модели');
    signal.throwIfAborted();
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}

function registerMathModel(isBoard, opts = {}) {
  const assetsDir = opts.assetsDir ?? DEFAULT_ASSETS_DIR;
  ipcMain.handle('math-model:status', async (event) => {
    if (!isBoard(event)) return false;
    const records = await Promise.all(pack.files.map((file) => stat(targetFor(file)).catch(() => null)));
    return records.every((record, index) => record?.size === pack.files[index].size);
  });
  ipcMain.handle('math-model:stored-bytes', async (event) => {
    if (!isBoard(event)) return 0;
    const records = await Promise.all(pack.files.map((file) => stat(targetFor(file)).catch(() => null)));
    return records.reduce((sum, record) => sum + (record?.size ?? 0), 0);
  });
  ipcMain.handle('math-model:cancel', async (event) => {
    if (isBoard(event)) await cancelDownloads();
  });
  ipcMain.handle('math-model:remove', async (event) => {
    if (!isBoard(event)) return;
    removal ??= cancelDownloads().then(() =>
      rm(path.join(app.getPath('userData'), 'math-model'), { recursive: true, force: true }),
    ).finally(() => { removal = undefined; });
    await removal;
  });
  ipcMain.handle('math-model:file', async (event, index, download) => {
    if (!isBoard(event) || removal || !Number.isInteger(index) || !pack.files[index]) throw new Error('Неизвестный файл модели');
    const file = pack.files[index];
    const target = targetFor(file);
    let contents = await readFile(target).catch(() => null);
    const valid = contents?.length === file.size && createHash('sha256').update(contents).digest('hex') === file.sha256;
    if (!valid) {
      if (removal || download !== true) throw new Error(contents ? 'Повреждён файл модели' : 'Файл модели недоступен');
      if (!downloads.has(index)) {
        const controller = new AbortController();
        const task = downloadFile(file, target, controller.signal).finally(() => downloads.delete(index));
        downloads.set(index, { controller, task });
      }
      await downloads.get(index).task;
      contents = await readFile(target);
    }
    return contents.buffer.slice(contents.byteOffset, contents.byteOffset + contents.byteLength);
  });
  ipcMain.handle('math-model:wasm', async (event) => {
    if (!isBoard(event)) throw new Error('Среда распознавания недоступна');
    const contents = await readFile(await resolveMathModelWasmPath(assetsDir));
    return contents.buffer.slice(contents.byteOffset, contents.byteOffset + contents.byteLength);
  });
}

module.exports = { registerMathModel, resolveMathModelWasmPath };
