import { describe, expect, it, vi } from 'vitest';
import {
  CLIPBOARD_TEXT_LIMIT,
  ICON_LIMIT,
  PRESENT_WINDOW_NAME,
  bridgeAllowed,
  clipboardTextAllowed,
  createTauriDoskaApi,
  iconAllowed,
  installTauriBridge,
  isExternalWebUrl,
  pngBytesFromDataUrl,
  rendererLogger,
  wireTitlebar,
  type Invoke,
  type PageContext,
} from '../../src/desktop/tauri-api';

const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const PNG_URL = `data:image/png;base64,${PNG_1x1}`;

function context(over: Partial<PageContext> = {}): PageContext {
  return {
    tauri: { core: { invoke: vi.fn(async () => null) } },
    isTop: true,
    windowName: '',
    protocol: 'http:',
    hostname: 'tauri.localhost',
    ...over,
  };
}

describe('вход в мост: только главное окно и главный фрейм приложения Tauri', () => {
  it('главное окно на tauri.localhost и на tauri: - мост есть', () => {
    expect(bridgeAllowed(context())).toBe(true);
    expect(bridgeAllowed(context({ protocol: 'tauri:', hostname: 'localhost' }))).toBe(true);
  });

  it('окно демонстрации, встроенный фрейм, внешний сайт, веб и Electron (file:) - моста нет', () => {
    expect(bridgeAllowed(context({ windowName: PRESENT_WINDOW_NAME }))).toBe(false);
    expect(bridgeAllowed(context({ isTop: false }))).toBe(false);
    expect(bridgeAllowed(context({ protocol: 'https:', hostname: 'abaxboard.ru' }))).toBe(false);
    expect(bridgeAllowed(context({ protocol: 'http:', hostname: 'localhost' }))).toBe(false);
    expect(bridgeAllowed(context({ protocol: 'file:', hostname: '' }))).toBe(false);
  });

  it('без глобального объекта Tauri (веб, Android) моста нет', () => {
    expect(bridgeAllowed(context({ tauri: undefined }))).toBe(false);
    expect(bridgeAllowed(context({ tauri: { core: {} } }))).toBe(false);
  });
});

describe('проверки аргументов', () => {
  it('внешняя ссылка - только http(s); адреса приложения и скрипты - нет', () => {
    expect(isExternalWebUrl('https://abaxboard.ru/downloads/')).toBe(true);
    expect(isExternalWebUrl('http://example.org')).toBe(true);
    expect(isExternalWebUrl('javascript:alert(1)')).toBe(false);
    expect(isExternalWebUrl('tauri://localhost/index.html')).toBe(false);
    expect(isExternalWebUrl('/relative')).toBe(false);
  });

  it('буфер: текст не длиннее 65536 символов', () => {
    expect(clipboardTextAllowed('x'.repeat(CLIPBOARD_TEXT_LIMIT))).toBe(true);
    expect(clipboardTextAllowed('x'.repeat(CLIPBOARD_TEXT_LIMIT + 1))).toBe(false);
    expect(clipboardTextAllowed(42)).toBe(false);
  });

  it('иконка: только PNG в data URL и не больше 2 МБ', () => {
    expect(iconAllowed(PNG_URL)).toBe(true);
    expect(iconAllowed('data:image/jpeg;base64,AAAA')).toBe(false);
    expect(iconAllowed(`data:image/png;base64,${'A'.repeat(ICON_LIMIT)}`)).toBe(false);
    expect(iconAllowed(null)).toBe(false);
  });

  it('картинка для буфера: декодируется и проверяется сигнатура PNG', () => {
    const bytes = pngBytesFromDataUrl(PNG_URL);
    expect([...bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(() => pngBytesFromDataUrl('data:image/jpeg;base64,/9j/')).toThrow('Invalid image');
    expect(() => pngBytesFromDataUrl(`data:image/png;base64,${Buffer.from('not png').toString('base64')}`)).toThrow(
      'Invalid image',
    );
    expect(() => pngBytesFromDataUrl('data:image/png;base64,!!!')).toThrow('Invalid image');
  });
});

describe('методы window.doskaAPI', () => {
  function setup(invokeImpl?: Invoke) {
    const invoke = vi.fn<Invoke>(invokeImpl ?? (async () => null));
    const fetchMock = vi.fn(
      async (_input?: unknown) => new Response(new Uint8Array([0, 97, 115, 109]), { status: 200 }),
    );
    const write = vi.fn(async () => undefined);
    const writeText = vi.fn(async () => undefined);
    const ClipboardItemCtor = vi.fn(function (this: unknown, items: Record<string, Blob>) {
      Object.assign(this as object, { items });
    }) as unknown as typeof ClipboardItem;
    const api = createTauriDoskaApi({
      invoke,
      wasmUrl: '/assets/ort-wasm-simd-threaded-abc.wasm',
      baseUrl: 'http://tauri.localhost/index.html',
      fetch: fetchMock as unknown as typeof fetch,
      clipboard: { writeText, write },
      ClipboardItemCtor,
    });
    return { api, invoke, fetchMock, write, writeText, ClipboardItemCtor };
  }

  it('проекты: команды Rust с аргументами; save сериализует проект целиком', async () => {
    const { api, invoke } = setup(async (cmd) =>
      cmd === 'boards_list' ? [{ id: 'p1' }] : cmd === 'boards_load' ? { id: 'p1' } : true,
    );
    expect(await api.list()).toEqual([{ id: 'p1' }]);
    expect(await api.load('p1')).toEqual({ id: 'p1' });
    await api.save({ id: 'p1', name: 'Доска' } as never);
    await api.remove('p1');
    expect(invoke).toHaveBeenCalledWith('boards_load', { id: 'p1' });
    expect(invoke).toHaveBeenCalledWith('boards_save_json', {
      id: 'p1',
      json: JSON.stringify({ id: 'p1', name: 'Доска' }),
    });
    expect(invoke).toHaveBeenCalledWith('boards_delete', { id: 'p1' });
  });

  it('saveJson отклоняет невалидные аргументы без обращения к Rust', async () => {
    const { api, invoke } = setup();
    await expect(api.saveJson(1 as unknown as string, '{}')).rejects.toThrow('Invalid board payload');
    await expect(api.saveJson('p1', 2 as unknown as string)).rejects.toThrow('Invalid board payload');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('ошибка из Rust приходит как Error с тем же текстом (проверки по message работают)', async () => {
    const { api } = setup(async () => {
      throw 'Повреждён файл модели';
    });
    await expect(api.mathModelFile(0, false)).rejects.toThrow('Повреждён файл модели');
    await expect(api.mathModelFile(0, false)).rejects.toBeInstanceOf(Error);
  });

  it('буфер: текст через clipboard, лимит и картинка только PNG', async () => {
    const { api, writeText, write, ClipboardItemCtor } = setup();
    await api.copyText('x + 1');
    expect(writeText).toHaveBeenCalledWith('x + 1');
    await expect(api.copyText('x'.repeat(CLIPBOARD_TEXT_LIMIT + 1))).rejects.toThrow('Не удалось скопировать формулу');
    await api.copyImage(PNG_URL);
    expect(ClipboardItemCtor).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
    await expect(api.copyImage('data:text/plain;base64,AAAA')).rejects.toThrow('Invalid image');
  });

  it('иконка: отказ без вызова Rust, если не PNG', async () => {
    const { api, invoke } = setup(async () => true);
    expect(await api.setAppIcon('data:image/gif;base64,R0lGOD')).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    expect(await api.setAppIcon(PNG_URL)).toBe(true);
    expect(invoke).toHaveBeenCalledWith('app_set_icon', { png: PNG_URL });
  });

  it('диалоги и экспорт: отмена дают null и false', async () => {
    const { api } = setup(async (cmd) => (cmd === 'export_png' ? false : null));
    expect(await api.pickPdf()).toBeNull();
    expect(await api.pickImage()).toBeNull();
    expect(await api.exportPng(PNG_URL, 'board.png')).toBe(false);
  });

  it('модель распознавания: файл как ArrayBuffer, WASM - из собранных ресурсов страницы', async () => {
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    const { api, invoke, fetchMock } = setup(async (cmd) =>
      cmd === 'math_model_file' ? bytes : cmd === 'math_model_status' ? true : 3,
    );
    expect(await api.mathModelFile(2, true)).toBe(bytes);
    expect(invoke).toHaveBeenCalledWith('math_model_file', { index: 2, download: true });
    expect(await api.mathModelStatus()).toBe(true);
    expect(await api.mathModelStoredBytes()).toBe(3);
    const wasm = await api.mathModelWasm();
    expect(wasm.byteLength).toBe(4);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('http://tauri.localhost/assets/ort-wasm-simd-threaded-abc.wasm');
  });

  it('совместная работа: методов share* в мосте нет, работает браузерная реализация', () => {
    const { api } = setup();
    expect(Object.keys(api).filter((k) => k.startsWith('share'))).toEqual([]);
  });
});

describe('титульная панель', () => {
  it('кнопки шлют window_control, состояние «развернуто» берётся у Rust и обновляется событием', async () => {
    document.body.innerHTML = `<div id="desktop-titlebar" hidden><div class="desktop-titlebar-drag"></div><button data-window-action="minimize"></button><button data-window-action="maximize"></button></div>`;
    let onMaximized: ((event: { payload: unknown }) => void) | undefined;
    const invoke = vi.fn<Invoke>(async (_cmd, args) => (args?.action === 'status' ? true : null));
    const listen = vi.fn(async (_name: string, handler: (event: { payload: unknown }) => void) => {
      onMaximized = handler;
    });
    expect(wireTitlebar(document, invoke, listen)).toBe(true);
    const bar = document.getElementById('desktop-titlebar')!;
    const maximize = bar.querySelector<HTMLElement>('[data-window-action="maximize"]')!;
    expect(bar.hidden).toBe(false);
    expect(bar.querySelector('.desktop-titlebar-drag')?.hasAttribute('data-tauri-drag-region')).toBe(true);
    expect(bar.querySelector('[data-window-action][data-tauri-drag-region]')).toBeNull();
    await vi.waitFor(() => expect(maximize.getAttribute('aria-label')).toBe('Восстановить размер окна'));
    onMaximized?.({ payload: false });
    expect(maximize.getAttribute('aria-label')).toBe('Развернуть окно');
    bar.querySelector<HTMLElement>('[data-window-action="minimize"]')!.click();
    expect(invoke).toHaveBeenCalledWith('window_control', { action: 'minimize' });
    expect(listen).toHaveBeenCalledWith('window:maximized', expect.any(Function));
  });

  it('без панели в разметке ничего не делает', () => {
    document.body.innerHTML = '';
    expect(
      wireTitlebar(
        document,
        vi.fn(async () => null),
        undefined,
      ),
    ).toBe(false);
  });
});

describe('журнал ошибок страницы', () => {
  it('не больше 50 записей и без длинного текста', () => {
    const invoke = vi.fn<Invoke>(async () => null);
    const log = rendererLogger(invoke);
    for (let i = 0; i < 80; i++) log('renderer-error', { message: 'x'.repeat(2000) });
    expect(invoke).toHaveBeenCalledTimes(50);
    const [, args] = invoke.mock.calls[0]!;
    expect(String((args as { detail: { message: string } }).detail.message)).toHaveLength(500);
  });
});

describe('установка моста на окно', () => {
  function fakeWindow(over: Partial<{ protocol: string; hostname: string; name: string }> = {}) {
    const listeners: Record<string, ((event: unknown) => void)[]> = {};
    const nativeOpen = vi.fn(() => ({ fake: true }));
    const win = {
      name: over.name ?? '',
      location: { protocol: over.protocol ?? 'http:', hostname: over.hostname ?? 'tauri.localhost' },
      navigator: {},
      fetch: vi.fn(),
      open: nativeOpen,
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        (listeners[type] ??= []).push(fn);
      },
    } as unknown as Window & { doskaAPI?: unknown };
    (win as unknown as { top: unknown }).top = win;
    return { win, listeners, nativeOpen };
  }

  it('ставит window.doskaAPI в главном окне, перехватывает внешние окна и отдаёт их в браузер', () => {
    const { win, nativeOpen } = fakeWindow();
    const invoke = vi.fn<Invoke>(async () => null);
    const tauri = { core: { invoke } };
    expect(installTauriBridge(win, document, tauri, '/w.wasm')).toBe(true);
    expect(win.doskaAPI).toBeDefined();
    win.open('https://abaxboard.ru/downloads/', '_blank');
    expect(invoke).toHaveBeenCalledWith('open_external', { url: 'https://abaxboard.ru/downloads/' });
    expect(nativeOpen).not.toHaveBeenCalled();
  });

  it('окно демонстрации и обычное открытие ссылки внутри приложения - без подмены', () => {
    const { win, nativeOpen } = fakeWindow();
    installTauriBridge(win, document, { core: { invoke: vi.fn(async () => null) } }, '/w.wasm');
    win.open('', PRESENT_WINDOW_NAME, 'popup');
    expect(nativeOpen).toHaveBeenCalledWith('', PRESENT_WINDOW_NAME, 'popup');
  });

  it('в вебе, Android и Electron ничего не ставит', () => {
    const { win } = fakeWindow({ protocol: 'https:', hostname: 'abaxboard.ru' });
    expect(installTauriBridge(win, document, { core: { invoke: vi.fn() } }, '/w.wasm')).toBe(false);
    expect(win.doskaAPI).toBeUndefined();
    const { win: presenter } = fakeWindow({ name: PRESENT_WINDOW_NAME });
    expect(installTauriBridge(presenter, document, { core: { invoke: vi.fn() } }, '/w.wasm')).toBe(false);
  });
});
