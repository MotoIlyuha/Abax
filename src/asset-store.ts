import type { Element, Page, Project } from './types';
import type { ApiClient } from './api-client';

// Тяжёлые картинки (data:image/… в base64) выносятся из JSON проекта в хранилище по хэшу содержимого:
// одинаковые картинки занимают одно место и по сети не гоняются дважды.

/** Префикс ссылки на вынесенную картинку: asset://<sha256 в hex>. */
export const ASSET_PREFIX = 'asset://';
const ASSET_RE = /^asset:\/\/([0-9a-f]{64})$/;
const DB_NAME = 'abax-assets';
const DB_STORE = 'assets';

export const assetRef = (hash: string): string => `${ASSET_PREFIX}${hash}`;

/** Хэш из ссылки asset://…; null — это не ссылка на вынесенную картинку. */
export function assetHashOf(src: string): string | null {
  return ASSET_RE.exec(src)?.[1] ?? null;
}

const isDataImage = (src: string): boolean => src.startsWith('data:image/');

// ----- SHA-256 -----

const PRIMES: number[] = [];
for (let n = 2; PRIMES.length < 64; n++) if (PRIMES.every(p => n % p !== 0)) PRIMES.push(n);
const frac32 = (v: number): number => Math.floor((v - Math.floor(v)) * 4294967296);
const K = PRIMES.map(p => frac32(Math.cbrt(p)) | 0);
const H0 = PRIMES.slice(0, 8).map(p => frac32(Math.sqrt(p)) | 0);
const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

/** SHA-256 без WebCrypto: запасной путь для окружений без crypto.subtle. */
export function sha256Hex(data: Uint8Array): string {
  const len = data.length;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(len / 0x20000000));
  view.setUint32(padded.length - 4, (len << 3) >>> 0);
  const h = Int32Array.from(H0);
  const w = new Int32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
  }
  return [...h].map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

const toHex = (buf: ArrayBuffer): string => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

/** SHA-256 в hex от строки (UTF-8) или байтов: через crypto.subtle, без него — своей реализацией. */
export async function computeAssetHash(dataUrlOrBytes: string | Uint8Array): Promise<string> {
  const bytes = typeof dataUrlOrBytes === 'string' ? new TextEncoder().encode(dataUrlOrBytes) : dataUrlOrBytes;
  const subtle = typeof crypto !== 'undefined' ? crypto.subtle : undefined;
  if (subtle) {
    try { return toHex(await subtle.digest('SHA-256', bytes as BufferSource)); } catch { /* небезопасный контекст — считаем сами */ }
  }
  return sha256Hex(bytes);
}

// ----- Хранилище -----

export interface AssetStoreOptions {
  /** IndexedDB для долговременного хранения; по умолчанию — глобальный, если он есть; null — только память. */
  idb?: IDBFactory | null;
  /** Предел памяти в символах при наличии IndexedDB (по умолчанию 64 МиБ). */
  maxMemChars?: number;
}

type Dict = Record<string, string>;

const DEFAULT_MAX_MEM_CHARS = 64 * 1024 * 1024;
const MAX_HASH_CACHE_ENTRIES = 128;

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class AssetStore {
  private readonly mem = new Map<string, string>();
  private readonly srcHashes = new Map<string, string>();
  private readonly persisted = new Set<string>();
  private memChars = 0;
  private readonly idb: IDBFactory | null;
  private readonly maxMemChars: number;
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  constructor(opts: AssetStoreOptions = {}) {
    this.idb = opts.idb !== undefined ? opts.idb : (typeof indexedDB !== 'undefined' ? indexedDB : null);
    this.maxMemChars = opts.maxMemChars ?? DEFAULT_MAX_MEM_CHARS;
  }

  private trimMem(keepHash?: string): void {
    if (!this.idb || this.memChars <= this.maxMemChars) return;
    for (const [key, value] of this.mem) {
      if (this.mem.size <= 1 || this.memChars <= this.maxMemChars) break;
      if (key === keepHash || !this.persisted.has(key)) continue;
      this.mem.delete(key);
      this.memChars -= value.length;
    }
  }

  private rememberMem(hash: string, dataUrl: string): void {
    const prev = this.mem.get(hash);
    if (prev !== undefined) {
      this.memChars -= prev.length;
      this.mem.delete(hash);
    }
    this.mem.set(hash, dataUrl);
    this.memChars += dataUrl.length;
    this.trimMem(hash);
  }

  private rememberSrcHash(src: string, hash: string): void {
    if (this.srcHashes.has(src)) this.srcHashes.delete(src);
    this.srcHashes.set(src, hash);
    while (this.srcHashes.size > MAX_HASH_CACHE_ENTRIES) {
      const oldest = this.srcHashes.keys().next().value;
      if (oldest === undefined) break;
      this.srcHashes.delete(oldest);
    }
  }

  private db(): Promise<IDBDatabase | null> {
    if (!this.idb) return Promise.resolve(null);
    this.dbPromise ??= new Promise<IDBDatabase | null>(resolve => {
      try {
        const req = this.idb!.open(DB_NAME, 1);
        req.onupgradeneeded = () => { req.result.createObjectStore(DB_STORE); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
    return this.dbPromise;
  }

  /** Положить картинку под хэшем (в памяти и, если есть, в IndexedDB). */
  async put(hash: string, dataUrl: string): Promise<void> {
    this.rememberMem(hash, dataUrl);
    const db = await this.db();
    if (!db) return;
    if (this.persisted.has(hash)) return;
    try {
      await request(db.transaction(DB_STORE, 'readwrite').objectStore(DB_STORE).put(dataUrl, hash));
      this.persisted.add(hash);
      this.trimMem(hash);
    } catch { /* память остаётся */ }
  }

  /** Картинка по хэшу; undefined — неизвестна. */
  async get(hash: string): Promise<string | undefined> {
    const cached = this.mem.get(hash);
    if (cached !== undefined) {
      this.mem.delete(hash);
      this.mem.set(hash, cached);
      return cached;
    }
    const db = await this.db();
    if (!db) return undefined;
    try {
      const v = await request(db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(hash));
      if (typeof v === 'string') {
        this.persisted.add(hash);
        this.rememberMem(hash, v);
        return v;
      }
    } catch { /* нет в IndexedDB */ }
    return undefined;
  }

  async has(hash: string): Promise<boolean> {
    return (await this.get(hash)) !== undefined;
  }

  get size(): number { return this.mem.size; }

  /**
   * Заменяет src вида data:image/… у картинок на asset://<sha256> и возвращает словарь вынесенных
   * картинок (хэш → data URL). Исходный проект не меняется; нетронутые страницы и элементы остаются теми же объектами.
   */
  async extractProjectAssets(project: Project): Promise<{ strippedProject: Project; assets: Dict }> {
    const assets: Dict = {};
    const hashes = new Map<string, string>(); // одинаковая строка — один подсчёт
    const strip = async (el: Element): Promise<Element> => {
      if (el.type !== 'image' || !isDataImage(el.src)) return el;
      let hash = hashes.get(el.src);
      if (!hash) {
        hash = this.srcHashes.get(el.src) ?? await computeAssetHash(el.src);
        this.rememberSrcHash(el.src, hash);
        hashes.set(el.src, hash);
        assets[hash] = el.src;
        await this.put(hash, el.src);
      }
      return { ...el, src: assetRef(hash) };
    };
    const pages = await mapPages(project.pages, strip);
    return { strippedProject: pages === project.pages ? project : { ...project, pages }, assets };
  }

  /**
   * Подставляет data:image/… вместо asset://… из хранилища (и из assets, если передан). Неизвестная
   * ссылка остаётся как есть. Исходный проект не меняется.
   */
  async hydrateProjectAssets(project: Project, assets: Dict = {}): Promise<Project> {
    const restore = async (el: Element): Promise<Element> => {
      if (el.type !== 'image') return el;
      const hash = assetHashOf(el.src);
      if (!hash) return el;
      const src = assets[hash] ?? await this.get(hash);
      return src ? { ...el, src } : el;
    };
    const pages = await mapPages(project.pages, restore);
    return pages === project.pages ? project : { ...project, pages };
  }
}

/** Применяет f к элементам страниц; без изменений возвращает тот же массив страниц. */
async function mapPages(pages: Page[], f: (el: Element) => Promise<Element>): Promise<Page[]> {
  let changed = false;
  const out: Page[] = [];
  for (const page of pages) {
    const els: Element[] = [];
    let pageChanged = false;
    for (const el of page.elements) {
      const next = await f(el);
      if (next !== el) pageChanged = true;
      els.push(next);
    }
    if (pageChanged) changed = true;
    out.push(pageChanged ? { ...page, elements: els } : page);
  }
  return changed ? out : pages;
}


// ----- Обмен с облачным сервером -----

/** Какие картинки сервер уже получил в этой сессии (чтобы не слать их снова при каждом сохранении). */
const uploaded = new Set<string>();

/** Для тестов и смены сервера: забыть, что уже отправлено. */
export function resetUploadedAssets(): void {
  uploaded.clear();
}

/** Хэши всех вынесенных картинок (asset://…) проекта. */
export function collectAssetHashes(project: Project): string[] {
  const out = new Set<string>();
  for (const page of project.pages) {
    for (const el of page.elements) {
      if (el.type !== 'image') continue;
      const h = assetHashOf(el.src);
      if (h) out.add(h);
    }
  }
  return [...out];
}

/** Выполняет f над элементами с ограничением числа одновременных запросов. */
async function pool<T>(items: readonly T[], limit: number, f: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await f(items[next++]);
  });
  await Promise.all(workers);
}

/**
 * Отправляет на сервер картинки (хэш → data URL), которых он ещё не получал в этой сессии. Повторная
 * отправка того, что на сервере уже есть, безвредна (дедупликация по хэшу). При ошибке бросает её —
 * вызывающий решает, повторять ли; удачно отправленные запоминаются.
 */
export async function uploadMissingAssets(assets: Record<string, string>, api: ApiClient): Promise<number> {
  const todo = Object.entries(assets).filter(([hash]) => !uploaded.has(hash));
  await pool(todo, 3, async ([hash, dataUrl]) => {
    const res = await api.request<{ hash: string }>('POST', '/api/assets', { dataUrl });
    // сервер посчитал другой хэш — значит, строка по пути изменилась; не запоминаем
    if (res?.hash === hash) uploaded.add(hash);
  });
  return todo.length;
}

/** Забыть, что эти картинки отправлены (сервер сообщил, что их у него нет, — например, его базу сбросили). */
export function forgetUploadedAssets(hashes: Iterable<string>): void {
  for (const h of hashes) uploaded.delete(h);
}

/** Запомнить, что сервер уже знает эти картинки (пришли с него или он сам попросил догрузить не их). */
export function markAssetsUploaded(hashes: Iterable<string>): void {
  for (const h of hashes) uploaded.add(h);
}

/**
 * Докачивает с сервера картинки проекта, которых нет в локальном хранилище, и кладёт их туда. Строка
 * проверяется по хэшу: чужая подмена не попадёт в хранилище. Возвращает хэши, которых получить не удалось.
 */
export async function fetchMissingAssets(project: Project, store: AssetStore, api: ApiClient): Promise<string[]> {
  const failed: string[] = [];
  const need: string[] = [];
  for (const hash of collectAssetHashes(project)) if (!(await store.has(hash))) need.push(hash);
  await pool(need, 4, async hash => {
    try {
      const text = await api.request<string>('GET', `/api/assets/${hash}?format=dataUrl`, undefined, { anonymous: true, text: true });
      if (typeof text === 'string' && (await computeAssetHash(text)) === hash) { await store.put(hash, text); uploaded.add(hash); }
      else failed.push(hash);
    } catch { failed.push(hash); }
  });
  return failed;
}
