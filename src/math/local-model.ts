import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import pack from './model-pack.json';
import type { MathModelFiles, ModelRequest, ModelResponse } from './model-workers';
import type { MathRecognizer } from './recognition';
import { warmMathTypesetting } from './typeset';

const keys = ['encoder', 'decoder', 'tokenizer', 'preprocess'] as const;
export const modelBytes = pack.files.reduce((total, file) => total + file.size, 0);
export const modelVersion = pack.revision;

type ModelPhase = 'checking' | 'missing' | 'stored' | 'downloading' | 'initializing' | 'ready' | 'error' | 'removing';

export interface ModelStatus {
  phase: ModelPhase;
  storedBytes?: number;
  progress?: number;
  message?: string;
}

let status: ModelStatus = { phase: 'checking' };
const listeners = new Set<(status: ModelStatus) => void>();
let storageCheck: Promise<ModelStatus> | undefined;
let operation: AbortController | undefined;
let removal: Promise<void> | undefined;

function publish(next: ModelStatus): ModelStatus {
  status = next;
  for (const listener of listeners) listener(next);
  return next;
}

export function watchModel(listener: (status: ModelStatus) => void): () => void {
  listeners.add(listener);
  listener(status);
  return () => {
    listeners.delete(listener);
  };
}

export function modelErrorMessage(error: unknown, phase: ModelPhase): string {
  if (error instanceof Error) {
    if (error.name === 'QuotaExceededError' || /ENOSPC/.test(error.message)) return 'Недостаточно места для модели';
    if (error.message.includes('Повреждён файл модели')) {
      return phase === 'downloading'
        ? 'Загруженный файл модели повреждён. Повторите загрузку'
        : 'Сохранённые файлы модели повреждены. Скачайте модель повторно';
    }
  }
  if (phase === 'initializing') return 'Не удалось запустить модель распознавания';
  if (phase === 'downloading') return 'Не удалось скачать модель распознавания';
  if (phase === 'removing') return 'Не удалось удалить модель распознавания';
  return 'Хранилище модели недоступно';
}

interface DesktopModel {
  mathModelStatus(): Promise<boolean>;
  mathModelFile(index: number, download: boolean): Promise<ArrayBuffer>;
  mathModelStoredBytes?(): Promise<number>;
  mathModelCancel?(): Promise<void>;
  mathModelRemove?(): Promise<void>;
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
    tx.onerror = () => reject(request.error ?? tx.error);
  });
}

async function storedFiles(): Promise<{ installed: boolean; storedBytes: number }> {
  if (desktop?.mathModelStatus) {
    const installed = await desktop.mathModelStatus();
    return { installed, storedBytes: installed ? modelBytes : ((await desktop.mathModelStoredBytes?.()) ?? 0) };
  }
  const db = await openCache();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files');
    const request = tx.objectStore('files').getAllKeys();
    tx.oncomplete = () => {
      const stored = pack.files.filter((_file, index) => request.result.includes(fileKey(index)));
      resolve({
        installed: stored.length === pack.files.length,
        storedBytes: stored.reduce((sum, file) => sum + file.size, 0),
      });
    };
    tx.onabort = () => reject(tx.error);
  });
}

export function inspectModelStorage(): Promise<ModelStatus> {
  if (operation || removal || status.phase === 'ready' || status.phase === 'error') return Promise.resolve(status);
  return (storageCheck ??= (async () => {
    const snapshot = status;
    try {
      const { installed, storedBytes } = await storedFiles();
      if (status === snapshot) publish({ phase: installed ? 'stored' : 'missing', storedBytes });
    } catch (error) {
      if (status === snapshot) publish({ phase: 'error', message: modelErrorMessage(error, 'checking') });
    }
    return status;
  })().finally(() => {
    storageCheck = undefined;
  }));
}

async function verified(bytes: ArrayBuffer, index: number): Promise<boolean> {
  const file = pack.files[index];
  if (bytes.byteLength !== file.size) return false;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
  return hash === file.sha256;
}

async function verifiedDownload(index: number, progress: (loaded: number) => void, signal: AbortSignal) {
  const file = pack.files[index];
  const url = new URL(import.meta.env.BASE_URL + 'math-model/' + pack.revision + '/' + file.path, document.baseURI);
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(300_000)]);
  let response = await fetch(url, { signal: requestSignal }).catch(() => undefined);
  // Статический хост может вернуть HTML страницы вместо отсутствующего файла.
  if (!response?.ok || response.headers.get('content-type')?.includes('text/html')) {
    void response?.body?.cancel().catch(() => {});
    response = await fetch(new URL(file.path, pack.source), { signal: requestSignal });
  }
  if (!response.ok || !response.body) throw new Error('Файл модели недоступен');
  const bytes = new Uint8Array(file.size);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.length > bytes.length) throw new Error('Повреждён файл модели');
      bytes.set(value, offset);
      offset += value.length;
      progress(offset);
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  if (offset !== file.size || !(await verified(bytes.buffer, index))) throw new Error('Повреждён файл модели');
  signal.throwIfAborted();
  await cached(fileKey(index), bytes.buffer);
  return bytes.buffer;
}

async function browserFile(index: number, download: boolean, progress: (loaded: number) => void, signal: AbortSignal) {
  const saved = await cached(fileKey(index));
  if (saved && (await verified(saved, index))) return saved;
  if (download) return verifiedDownload(index, progress, signal);
  throw new Error(saved ? 'Повреждён файл модели' : 'Файл модели недоступен');
}

async function browserWasm(signal: AbortSignal): Promise<ArrayBuffer> {
  const key = 'wasm:' + wasmUrl;
  const stored = await cached(key);
  if (stored) return stored;
  const response = await fetch(new URL(wasmUrl, document.baseURI), { signal });
  if (!response.ok) throw new Error('Среда распознавания недоступна');
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  await cached(key, bytes);
  return bytes;
}

async function initialize(download: boolean, signal: AbortSignal): Promise<Worker> {
  const entries: [string, ArrayBuffer][] = [];
  let loaded = 0;
  let lastPercent = -1;
  const progress = (bytes: number) => {
    const fraction = (loaded + bytes) / modelBytes;
    const percent = Math.floor(fraction * 100);
    if (download && !desktop && percent !== lastPercent && !signal.aborted) {
      lastPercent = percent;
      publish({ ...status, progress: fraction });
    }
  };
  for (const [index, key] of keys.entries()) {
    signal.throwIfAborted();
    const file = pack.files[index];
    const bytes = desktop?.mathModelFile
      ? await desktop.mathModelFile(index, download)
      : await browserFile(index, download, progress, signal);
    signal.throwIfAborted();
    if (bytes.byteLength !== file.size) throw new Error('Повреждён файл модели');
    entries.push([key, bytes]);
    loaded += file.size;
    progress(0);
  }
  publish({ phase: 'initializing', storedBytes: modelBytes });
  const [wasm, , { default: ModelWorker }] = await Promise.all([
    desktop?.mathModelWasm ? desktop.mathModelWasm() : browserWasm(signal),
    warmMathTypesetting(),
    import('./model.worker?worker&inline'),
  ]);
  signal.throwIfAborted();
  const files = Object.fromEntries([...entries, ['wasm', wasm]]) as unknown as MathModelFiles;
  const next = new ModelWorker({ name: 'abax-math-recognition' });
  try {
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: unknown) => {
        clearTimeout(timeout);
        signal.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve();
      };
      const abort = () => finish(signal.reason);
      const timeout = setTimeout(() => finish(new Error('Модель долго запускается')), 60_000);
      signal.addEventListener('abort', abort, { once: true });
      next.onmessage = (event: MessageEvent<ModelResponse>) => {
        finish(event.data.type === 'initialized' ? undefined : new Error('Не удалось запустить модель'));
      };
      next.onerror = (event) => finish(new Error(event.message));
      try {
        next.postMessage({ type: 'init', files } satisfies ModelRequest, Object.values(files));
      } catch (error) {
        finish(error);
      }
    });
    signal.throwIfAborted();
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
      publish({ phase: 'error', storedBytes: modelBytes, message: 'Не удалось запустить модель распознавания' });
    }
  });
  worker = next;
  return next;
}

export function prepareModel(download: boolean): Promise<Worker> {
  if (removal) return Promise.reject(new Error('Модель удаляется'));
  if (initialization) return initialization;
  const controller = new AbortController();
  operation = controller;
  if (download && !desktop) void navigator.storage?.persist?.().catch(() => {});
  const task = Promise.resolve()
    .then(() => initialize(download, controller.signal))
    .then((next) => {
      controller.signal.throwIfAborted();
      publish({ phase: 'ready', storedBytes: modelBytes });
      return next;
    })
    .catch(async (error) => {
      const files = await storedFiles().catch(() => undefined);
      if (status.phase !== 'removing') {
        if (controller.signal.aborted) {
          publish({ phase: files?.installed ? 'stored' : 'missing', storedBytes: files?.storedBytes });
        } else {
          publish({ phase: 'error', storedBytes: files?.storedBytes, message: modelErrorMessage(error, status.phase) });
        }
      }
      throw error;
    })
    .finally(() => {
      operation = undefined;
      if (!worker) initialization = undefined;
    });
  initialization = task;
  publish({
    phase: download ? 'downloading' : 'initializing',
    storedBytes: status.storedBytes,
    progress: download && !desktop ? 0 : undefined,
  });
  return task;
}

export function cancelModel(): void {
  if (!operation || operation.signal.aborted) return;
  operation.abort();
  void desktop?.mathModelCancel?.().catch(() => {});
}

export function removeModel(): Promise<void> {
  if (removal) return removal;
  removal = Promise.resolve()
    .then(async () => {
      publish({ phase: 'removing' });
      cancelModel();
      await initialization?.catch(() => {});
      const previous = worker;
      worker = initialization = undefined;
      previous?.dispatchEvent(new Event('error'));
      previous?.terminate();
      if (desktop?.mathModelRemove) await desktop.mathModelRemove();
      else {
        const db = await openCache();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('files', 'readwrite');
          tx.objectStore('files').clear();
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
        });
      }
      publish({ phase: 'missing', storedBytes: 0 });
    })
    .catch((error) => {
      publish({ phase: 'error', message: modelErrorMessage(error, 'removing') });
      throw error;
    })
    .finally(() => {
      removal = undefined;
    });
  return removal;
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
