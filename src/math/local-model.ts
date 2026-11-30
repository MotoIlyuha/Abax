import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import ModelWorker from './model.worker?worker&inline';
import pack from './model-pack.json';
import type { MathModelFiles, ModelRequest, ModelResponse } from './model-workers';
import type { MathRecognizer } from './recognition';
import { warmMathTypesetting } from './typeset';

const keys = ['encoder', 'decoder', 'tokenizer', 'preprocess'] as const;
const totalBytes = pack.files.reduce((total, file) => total + file.size, 0);

interface DesktopModel {
  mathModelStatus(): Promise<boolean>;
  mathModelFile(index: number, download: boolean): Promise<ArrayBuffer>;
  mathModelWasm(): Promise<ArrayBuffer>;
}

const desktop = (window as unknown as { doskaAPI?: DesktopModel }).doskaAPI;
let database: Promise<IDBDatabase> | undefined;
let worker: Worker | undefined;
let initialization: Promise<Worker> | undefined;
let id = 0;

function openCache(): Promise<IDBDatabase> {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('abax-math-model', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    database = undefined;
    throw error;
  }));
}

function fileKey(index: number): string {
  return pack.revision + '/' + pack.files[index].path;
}

async function cached(key: string, value?: ArrayBuffer): Promise<ArrayBuffer | undefined> {
  const db = await openCache();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', value ? 'readwrite' : 'readonly');
    const store = tx.objectStore('files');
    const request = value ? store.put(value, key) : store.get(key);
    tx.oncomplete = () => resolve(value ?? request.result);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

export async function modelInstalled(): Promise<boolean> {
  if (worker) return true;
  if (desktop?.mathModelStatus) return desktop.mathModelStatus();
  const db = await openCache();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files');
    const request = tx.objectStore('files').getAllKeys();
    tx.oncomplete = () => resolve(pack.files.every((file) => request.result.includes(pack.revision + '/' + file.path)));
    tx.onabort = () => reject(tx.error);
  });
}

async function verifiedDownload(index: number, progress: (loaded: number) => void) {
  const file = pack.files[index];
  const url = new URL(import.meta.env.BASE_URL + 'math-model/' + pack.revision + '/' + file.path, document.baseURI);
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok || !response.body) throw new Error('Файл модели недоступен');
  const bytes = new Uint8Array(file.size);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.length > bytes.length) throw new Error('Неверный размер файла модели');
      bytes.set(value, offset);
      offset += value.length;
      progress(offset);
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
  if (offset !== file.size || hash !== file.sha256) throw new Error('Повреждён файл модели');
  await cached(fileKey(index), bytes.buffer);
  return bytes.buffer;
}

async function browserWasm(): Promise<ArrayBuffer> {
  const key = 'wasm:' + wasmUrl;
  const stored = await cached(key);
  if (stored) return stored;
  const response = await fetch(new URL(wasmUrl, document.baseURI));
  if (!response.ok) throw new Error('Среда распознавания недоступна');
  const bytes = await response.arrayBuffer();
  await cached(key, bytes);
  return bytes;
}

async function initialize(download: boolean, onProgress: (progress: number) => void): Promise<Worker> {
  const entries: [string, ArrayBuffer][] = [];
  let loaded = 0;
  for (const [index, key] of keys.entries()) {
    const file = pack.files[index];
    const bytes = desktop?.mathModelFile
      ? await desktop.mathModelFile(index, download)
      : ((await cached(fileKey(index))) ??
        (download ? await verifiedDownload(index, (n) => onProgress((loaded + n) / totalBytes)) : null));
    if (!bytes || bytes.byteLength !== file.size) throw new Error('Файл модели недоступен');
    entries.push([key, bytes]);
    loaded += file.size;
    onProgress(loaded / totalBytes);
  }
  const [wasm] = await Promise.all([
    desktop?.mathModelWasm ? desktop.mathModelWasm() : browserWasm(),
    warmMathTypesetting(),
  ]);
  const files = Object.fromEntries([...entries, ['wasm', wasm]]) as unknown as MathModelFiles;
  const next = new ModelWorker({ name: 'abax-math-recognition' });
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Модель долго запускается')), 60_000);
      next.onmessage = (event: MessageEvent<ModelResponse>) => {
        clearTimeout(timeout);
        if (event.data.type === 'initialized') resolve();
        else reject(new Error('Не удалось запустить модель'));
      };
      next.onerror = (event) => {
        clearTimeout(timeout);
        reject(new Error(event.message));
      };
      next.postMessage({ type: 'init', files } satisfies ModelRequest, Object.values(files));
    });
  } catch (error) {
    next.terminate();
    throw error;
  }
  next.onmessage = next.onerror = null;
  next.addEventListener('error', () => {
    next.terminate();
    if (worker === next) {
      worker = undefined;
      initialization = undefined;
    }
  });
  worker = next;
  return next;
}

export function prepareModel(download: boolean, progress: (value: number) => void = () => {}): Promise<Worker> {
  if (download && !desktop) void navigator.storage?.persist?.().catch(() => {});
  return (initialization ??= initialize(download, progress).catch((error) => {
    initialization = undefined;
    throw error;
  }));
}

export const localMathRecognizer: MathRecognizer = {
  async recognize(strokes, signal) {
    const model = await prepareModel(false);
    signal.throwIfAborted();
    const requestId = ++id;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout);
        model.removeEventListener('message', message);
        model.removeEventListener('error', error);
        signal.removeEventListener('abort', abort);
      };
      const abort = () => {
        cleanup();
        model.postMessage({ type: 'cancel', id: requestId } satisfies ModelRequest);
        reject(signal.reason);
      };
      const error = () => {
        cleanup();
        reject(new Error('Не удалось распознать формулу'));
      };
      const timeout = setTimeout(() => {
        model.postMessage({ type: 'cancel', id: requestId } satisfies ModelRequest);
        error();
      }, 35_000);
      const message = (event: MessageEvent<ModelResponse>) => {
        const data = event.data;
        if (!('id' in data) || data.id !== requestId) return;
        cleanup();
        if (data.type === 'result') resolve(data.latex);
        else reject(new Error('Не удалось распознать формулу'));
      };
      model.addEventListener('message', message);
      model.addEventListener('error', error);
      signal.addEventListener('abort', abort, { once: true });
      model.postMessage({ type: 'run', id: requestId, strokes } satisfies ModelRequest);
    });
  },
};
