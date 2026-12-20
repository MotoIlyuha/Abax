// Мост window.doskaAPI для экспериментальной сборки Abax на Tauri v2 (Windows, системный WebView2).
// Контракт тот же, что у electron/preload.cjs: фронтенд не знает, какая оболочка его запустила.
// Команды выполняет Rust (src-tauri/src). Здесь остаются проверки входа, подготовка данных и методы,
// которые в WebView2 удобнее делать самой странице: буфер обмена, файл WASM, ссылки и титульная панель.

import type { Project, ProjectMeta } from '../types';

/** Имя окна демонстрации (src/present.ts). Мост ему не выдаём: это не главное окно приложения. */
export const PRESENT_WINDOW_NAME = 'doska-present';
/** Лимит текста для буфера обмена, как в electron/main.cjs. */
export const CLIPBOARD_TEXT_LIMIT = 65_536;
/** Максимальный размер иконки в base64, как ICON_MAX в electron/main.cjs. */
export const ICON_LIMIT = 2 * 1024 * 1024;
const PNG_PREFIX = 'data:image/png;base64,';
/** Признак сборки в appInfo: по нему обновление предлагает файл WebView2, а не Electron. */
export const APP_EDITION = 'webview2';
/** Сколько записей журнала отправляем из страницы за один запуск: защита от шторма ошибок. */
const RENDERER_LOG_LIMIT = 50;
const LOG_TEXT_LIMIT = 500;

export type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export type Listen = (event: string, handler: (event: { payload: unknown }) => void) => Promise<unknown>;

/** Глобальный объект Tauri при withGlobalTauri: window.__TAURI__ (см. src-tauri/tauri.conf.json). */
export interface TauriGlobal {
  core?: { invoke?: Invoke };
  event?: { listen?: Listen };
}

/** Что известно о странице, в которой загружен скрипт. */
export interface PageContext {
  tauri: TauriGlobal | undefined;
  /** Главный фрейм, а не встроенный. */
  isTop: boolean;
  windowName: string;
  protocol: string;
  hostname: string;
}

/**
 * Мост выдаём только главному фрейму главного окна приложения Tauri: не окну демонстрации,
 * не встроенным фреймам и не внешним сайтам. Окна, которые открыли другие адреса, сюда не попадают
 * из-за проверки протокола; Rust дополнительно проверяет метку окна в каждой команде.
 */
export function bridgeAllowed(ctx: PageContext): boolean {
  if (typeof ctx.tauri?.core?.invoke !== 'function') return false;
  if (!ctx.isTop || ctx.windowName === PRESENT_WINDOW_NAME) return false;
  if (ctx.protocol === 'tauri:') return true;
  return (ctx.protocol === 'http:' || ctx.protocol === 'https:') && ctx.hostname === 'tauri.localhost';
}

/** Внешняя веб-ссылка (открывается в браузере системы), а не адрес приложения. */
export function isExternalWebUrl(href: string): boolean {
  try {
    const url = new URL(href);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Текст для буфера обмена: строка и не длиннее лимита. */
export function clipboardTextAllowed(value: unknown): value is string {
  return typeof value === 'string' && value.length <= CLIPBOARD_TEXT_LIMIT;
}

/** Только PNG в data URL и не длиннее лимита иконки. */
export function iconAllowed(png: unknown): png is string {
  return typeof png === 'string' && png.startsWith(PNG_PREFIX) && png.length <= ICON_LIMIT;
}

/** Декодирует base64 PNG и проверяет сигнатуру PNG; иначе — ошибка «Invalid image», как в Electron. */
export function pngBytesFromDataUrl(dataUrl: unknown): Uint8Array<ArrayBuffer> {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(PNG_PREFIX)) throw new Error('Invalid image');
  let binary: string;
  try {
    binary = atob(dataUrl.slice(PNG_PREFIX.length));
  } catch {
    throw new Error('Invalid image');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const signature = [0x89, 0x50, 0x4e, 0x47];
  if (bytes.length < signature.length || signature.some((byte, i) => bytes[i] !== byte))
    throw new Error('Invalid image');
  return bytes;
}

/** Ошибка из Rust приходит строкой: переводим в Error, чтобы проверки по message работали как в Electron. */
async function call(invoke: Invoke, command: string, args?: Record<string, unknown>): Promise<unknown> {
  try {
    return await invoke(command, args);
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
}

export interface BridgeDeps {
  invoke: Invoke;
  /** Адрес ort-wasm-simd-threaded.wasm из сборки (import ... ?url), относительно baseUrl. */
  wasmUrl: string;
  baseUrl: string;
  fetch: typeof fetch;
  clipboard: Pick<Clipboard, 'writeText' | 'write'> | undefined;
  ClipboardItemCtor: typeof ClipboardItem | undefined;
}

/**
 * Объект window.doskaAPI. Методы совместной работы (share*) сюда не входят: src/app.ts берёт
 * браузерную реализацию (комната во вкладке и облачный ретранслятор), если их нет. LAN-режим Electron
 * в этой сборке не реализован, см. src-tauri/README.md.
 */
export function createTauriDoskaApi(deps: BridgeDeps) {
  const { invoke } = deps;
  const api = {
    list: async (): Promise<ProjectMeta[]> => (await call(invoke, 'boards_list')) as ProjectMeta[],
    load: async (id: string): Promise<Project | null> => (await call(invoke, 'boards_load', { id })) as Project | null,
    save: (project: Project): Promise<void> => api.saveJson(project.id, JSON.stringify(project)),
    saveJson: async (id: string, json: string): Promise<void> => {
      if (typeof id !== 'string' || typeof json !== 'string') throw new Error('Invalid board payload');
      await call(invoke, 'boards_save_json', { id, json });
    },
    remove: async (id: string): Promise<void> => {
      await call(invoke, 'boards_delete', { id });
    },
    exportPng: async (dataUrl: string, name: string): Promise<boolean> =>
      (await call(invoke, 'export_png', { dataUrl, name })) === true,
    pickPdf: async (): Promise<string | null> => ((await call(invoke, 'pick_pdf')) as string | null) ?? null,
    pickImage: async (): Promise<string | null> => ((await call(invoke, 'pick_image')) as string | null) ?? null,
    appInfo: async (): Promise<{ platform: string; portable: boolean; edition: string }> =>
      (await call(invoke, 'app_info')) as { platform: string; portable: boolean; edition: string },
    setAppIcon: async (png: string): Promise<boolean> => {
      if (!iconAllowed(png)) return false;
      return (await call(invoke, 'app_set_icon', { png })) === true;
    },
    copyText: async (value: string): Promise<void> => {
      if (!clipboardTextAllowed(value) || !deps.clipboard) throw new Error('Не удалось скопировать формулу');
      await deps.clipboard.writeText(value);
    },
    copyImage: async (dataUrl: string): Promise<void> => {
      const bytes = pngBytesFromDataUrl(dataUrl);
      if (!deps.clipboard || !deps.ClipboardItemCtor) throw new Error('Invalid image');
      const blob = new Blob([bytes], { type: 'image/png' });
      await deps.clipboard.write([new deps.ClipboardItemCtor({ 'image/png': blob })]);
    },
    mathModelStatus: async (): Promise<boolean> => (await call(invoke, 'math_model_status')) === true,
    mathModelStoredBytes: async (): Promise<number> => Number(await call(invoke, 'math_model_stored_bytes')) || 0,
    mathModelCancel: async (): Promise<void> => {
      await call(invoke, 'math_model_cancel');
    },
    mathModelRemove: async (): Promise<void> => {
      await call(invoke, 'math_model_remove');
    },
    mathModelFile: async (index: number, download: boolean): Promise<ArrayBuffer> => {
      const bytes = await call(invoke, 'math_model_file', { index, download });
      if (!(bytes instanceof ArrayBuffer)) throw new Error('Файл модели недоступен');
      return bytes;
    },
    /** WASM читаем из собранных ресурсов страницы (тот же файл, что импортирует src/math/local-model.ts). */
    mathModelWasm: async (): Promise<ArrayBuffer> => {
      const response = await deps.fetch(new URL(deps.wasmUrl, deps.baseUrl).href);
      if (!response.ok) throw new Error('Среда распознавания недоступна');
      return response.arrayBuffer();
    },
  };
  return api;
}

export type TauriDoskaApi = ReturnType<typeof createTauriDoskaApi>;

/** Подпись титульной панели: как у Electron (preload.cjs), только по данным Tauri. */
export function applyMaximizedLabel(maximize: HTMLElement, maximized: boolean): void {
  const label = maximized ? 'Восстановить размер окна' : 'Развернуть окно';
  maximize.dataset.maximized = String(maximized);
  maximize.title = label;
  maximize.setAttribute('aria-label', label);
}

/** Титульная панель #desktop-titlebar: кнопки окна, состояние «развернуто», подсказка для мыши. */
export function wireTitlebar(doc: Document, invoke: Invoke, listen: Listen | undefined): boolean {
  const titlebar = doc.getElementById('desktop-titlebar');
  const maximize = titlebar?.querySelector<HTMLElement>('[data-window-action="maximize"]');
  if (!titlebar || !maximize) return false;
  const update = (maximized: boolean) => applyMaximizedLabel(maximize, maximized);
  if (listen) void listen('window:maximized', (event) => update(event.payload === true)).catch(() => {});
  void call(invoke, 'window_control', { action: 'status' }).then(
    (value) => update(value === true),
    () => {},
  );
  for (const button of titlebar.querySelectorAll<HTMLElement>('[data-window-action]')) {
    button.addEventListener('click', () => {
      void call(invoke, 'window_control', { action: button.dataset.windowAction }).catch(() => {});
    });
  }
  titlebar.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'mouse') titlebar.setAttribute('data-mouse-hover', '');
  });
  doc.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse' && event.clientY >= 40) titlebar.removeAttribute('data-mouse-hover');
  });
  titlebar.hidden = false;
  return true;
}

/** Ограниченный журнал ошибок страницы: не больше RENDERER_LOG_LIMIT записей и без длинного текста. */
export function rendererLogger(invoke: Invoke): (event: string, detail: Record<string, string>) => void {
  let sent = 0;
  return (event, detail) => {
    if (sent++ >= RENDERER_LOG_LIMIT) return;
    const clipped = Object.fromEntries(Object.entries(detail).map(([k, v]) => [k, v.slice(0, LOG_TEXT_LIMIT)]));
    void call(invoke, 'diagnostics_write', { level: 'error', event, detail: clipped }).catch(() => {});
  };
}

/**
 * Ставит мост на страницу, если она открыта в приложении Tauri (главное окно, главный фрейм).
 * Возвращает false в вебе, в Android, в Electron и в окне демонстрации: там ничего не меняется.
 */
export function installTauriBridge(
  win: Window,
  doc: Document,
  tauri: TauriGlobal | undefined,
  wasmUrl: string,
): boolean {
  let isTop = false;
  try {
    isTop = win.top === win;
  } catch {
    isTop = false;
  }
  const ctx: PageContext = {
    tauri,
    isTop,
    windowName: win.name,
    protocol: win.location.protocol,
    hostname: win.location.hostname,
  };
  if (!bridgeAllowed(ctx)) return false;
  const invoke: Invoke = (command, args) => (tauri?.core?.invoke as Invoke)(command, args);
  const api = createTauriDoskaApi({
    invoke,
    wasmUrl,
    baseUrl: doc.baseURI,
    fetch: (input) => win.fetch(input),
    clipboard: win.navigator.clipboard,
    ClipboardItemCtor: (win as unknown as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem,
  });
  (win as Window & { doskaAPI?: unknown }).doskaAPI = api;

  // Внешние ссылки открываем в браузере системы, а не внутри окна приложения (как setWindowOpenHandler в Electron).
  const nativeOpen = win.open.bind(win);
  win.open = ((url?: string | URL, target?: string, features?: string) => {
    const href = typeof url === 'string' ? url : (url?.toString() ?? '');
    if (target !== PRESENT_WINDOW_NAME && isExternalWebUrl(href)) {
      void call(invoke, 'open_external', { url: href }).catch(() => {});
      return null;
    }
    return nativeOpen(url, target, features);
  }) as typeof win.open;
  doc.addEventListener(
    'click',
    (event) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(link instanceof HTMLAnchorElement) || !isExternalWebUrl(link.href)) return;
      event.preventDefault();
      void call(invoke, 'open_external', { url: link.href }).catch(() => {});
    },
    true,
  );

  const log = rendererLogger(invoke);
  win.addEventListener('error', (event) =>
    log('renderer-error', { message: String(event.message), source: String(event.filename) }),
  );
  win.addEventListener('unhandledrejection', (event) => log('unhandled-rejection', { message: String(event.reason) }));

  const listen = tauri?.event?.listen?.bind(tauri.event);
  const wire = () => wireTitlebar(doc, invoke, listen);
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', () => wire(), { once: true });
  else wire();
  return true;
}
