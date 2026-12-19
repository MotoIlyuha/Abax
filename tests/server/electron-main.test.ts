// main-процесс Electron с подменённым модулем electron: проверяем IPC-обработчики
// на настоящей файловой системе (временный userData) и настоящем сервере совместной работы.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import ts from 'typescript';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const MAIN = require.resolve('../../electron/main.cjs');
const PRELOAD = require.resolve('../../electron/preload.cjs');

type Handler = (e: unknown, ...args: unknown[]) => Promise<any>;

class FakeWindow {
  static all: FakeWindow[] = [];
  static getAllWindows() { return FakeWindow.all; }
  url = '';
  file = '';
  icon: unknown = null;
  destroyed = false;
  minimized = false;
  maximized = false;
  minimize() { this.minimized = true; }
  maximize() { this.maximized = true; this.windowListeners.get('maximize')?.(); }
  unmaximize() { this.maximized = false; this.windowListeners.get('unmaximize')?.(); }
  isMaximized() { return this.maximized; }
  close() { this.destroyed = true; }
  windowListeners = new Map<string, () => void>();
  on(event: string, listener: () => void) { this.windowListeners.set(event, listener); }
  visible = true;
  focused = false;
  setIcon(img: unknown) { this.icon = img; }
  isDestroyed() { return this.destroyed; }
  isMinimized() { return this.minimized; }
  restore() { this.minimized = false; }
  isVisible() { return this.visible; }
  show() { this.visible = true; }
  focus() { this.focused = true; }
  listeners = new Map<string, (...a: unknown[]) => void>();
  openHandler: ((d: { url?: string; frameName: string }) => Record<string, any>) | null = null;
  webContents = {
    mainFrame: {},
    send: vi.fn(),
    invalidate: vi.fn(),
    toggleDevTools: vi.fn(),
    isCrashed: () => false,
    isDestroyed: () => this.destroyed,
    on: (ev: string, fn: (...a: unknown[]) => void) => { this.listeners.set(ev, fn); },
    setWindowOpenHandler: (fn: (d: { url?: string; frameName: string }) => Record<string, any>) => { this.openHandler = fn; },
  };
  loadCalls = 0;
  constructor(public opts: Record<string, unknown>) { FakeWindow.all.push(this); }
  async loadURL(u: string) { this.url = u; this.loadCalls++; }
  async loadFile(f: string) { this.file = f; this.loadCalls++; if (f.includes('missing')) throw new Error('нет файла'); }
}

const handlers = new Map<string, Handler>();
const appEvents = new Map<string, (...args: any[]) => void>();
const dialog = {
  showOpenDialog: vi.fn(),
  showSaveDialog: vi.fn(),
  showErrorBox: vi.fn(),
  showMessageBox: vi.fn(async () => ({ response: 0 })),
};
let userData: string;
const appData = path.join(os.tmpdir(), 'appdata-fake');
let isPackaged = false;
let ready: Promise<void>;
const fakeElectron = {
  app: {
    get isPackaged() { return isPackaged; },
    getPath: (name: string) => (name === 'appData' ? appData : userData),
    setPath: vi.fn(),
    whenReady: () => ready,
    isReady: () => true,
    requestSingleInstanceLock: () => true,
    setAsDefaultProtocolClient: vi.fn((..._args: unknown[]) => true),
    disableHardwareAcceleration: vi.fn(),
    relaunch: vi.fn(),
    exit: vi.fn(),
    on: (ev: string, fn: (...args: any[]) => void) => { appEvents.set(ev, fn); },
    quit: vi.fn(),
    commandLine: { appendSwitch: vi.fn() },
  },
  BrowserWindow: FakeWindow,
  ipcMain: { handle: (ch: string, fn: Handler) => { handlers.set(ch, fn); } },
  dialog,
  shell: { openExternal: vi.fn() },
  contextBridge: { exposeInMainWorld: vi.fn() },
  nativeImage: {
    createFromDataURL: (url: string) => ({ url, isEmpty: () => url.endsWith(',') }),
  },
  ipcRenderer: { invoke: vi.fn(async (...a: unknown[]) => a) },
};

// подменяем electron в кэше CommonJS до загрузки main.cjs
const electronPath = require.resolve('electron');
const fakeModule = new Module(electronPath);
fakeModule.filename = electronPath;
fakeModule.loaded = true;
fakeModule.exports = fakeElectron;
require.cache[electronPath] = fakeModule;

async function freePort(): Promise<number> {
  return new Promise(resolve => {
    const s = net.createServer().listen(0, () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

async function loadMain(opts: { packaged?: boolean } = {}): Promise<void> {
  isPackaged = !!opts.packaged;
  ready = Promise.resolve();
  delete require.cache[MAIN];
  handlers.clear();
  FakeWindow.all = [];
  require(MAIN);
  await ready;
  await new Promise(r => setTimeout(r, 0));
}
const invoke = (ch: string, ...args: unknown[]) => handlers.get(ch)!({}, ...args);

beforeEach(async () => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'doska-ud-'));
  dialog.showOpenDialog.mockReset();
  dialog.showSaveDialog.mockReset();
  dialog.showErrorBox.mockReset();
  fakeElectron.app.setAsDefaultProtocolClient.mockClear();
  process.env.DOSKA_SHARE_PORT = String(await freePort());
});
afterAll(async () => {
  await handlers.get('share:stop')?.({});
});

describe('окно', () => {
  it('в разработке грузит dev-сервер Vite с изолированным preload', async () => {
    await loadMain();
    const w = FakeWindow.all[0];
    expect(w.url).toBe('http://localhost:5173');
    const prefs = w.opts.webPreferences as Record<string, unknown>;
    expect(prefs).toMatchObject({ contextIsolation: true, nodeIntegration: false });
    expect(prefs.preload).toBe(PRELOAD);
    expect(prefs.additionalArguments).toContain('--abax-window-titlebar');
    expect(w.opts.frame).toBe(false);
    expect(w.maximized).toBe(true);
  });

  it('управляет окном только из главного фрейма и сообщает о разворачивании', async () => {
    await loadMain();
    const w = FakeWindow.all[0];
    const control = handlers.get('window:control')!;
    const event = { sender: w.webContents, senderFrame: w.webContents.mainFrame };

    await control({ ...event, senderFrame: {} }, 'close');
    await control({ ...event, sender: {} }, 'close');
    expect(w.destroyed).toBe(false);
    expect(await control(event, 'status')).toBe(true);

    await control(event, 'maximize');
    expect(w.maximized).toBe(false);
    expect(w.webContents.send).toHaveBeenLastCalledWith('window:maximized', false);
    await control(event, 'maximize');
    expect(w.maximized).toBe(true);
    expect(w.webContents.send).toHaveBeenLastCalledWith('window:maximized', true);

    await control(event, 'minimize');
    expect(w.minimized).toBe(true);
    await control(event, 'close');
    expect(w.destroyed).toBe(true);
  });

  it('в сборке грузит dist/index.html', async () => {
    await loadMain({ packaged: true });
    expect(FakeWindow.all[0].file).toBe(path.join(path.dirname(MAIN), '..', 'dist', 'index.html'));
  });

  it('после переименования в Abax данные остаются в прежней папке профиля Doska', async () => {
    fakeElectron.app.setPath.mockClear();
    await loadMain({ packaged: true });
    expect(fakeElectron.app.setPath).toHaveBeenCalledWith('userData', path.join(appData, 'Doska'));
  });

  it('регистрирует схему abax:// для кнопки «Открыть в приложении»', async () => {
    await loadMain({ packaged: true });
    expect(fakeElectron.app.setAsDefaultProtocolClient).toHaveBeenCalled();
    expect(fakeElectron.app.setAsDefaultProtocolClient.mock.calls[0][0]).toBe('abax');
  });

  it('ссылку abax:// из второго экземпляра открывает в уже запущенном окне', async () => {
    await loadMain();
    const w = FakeWindow.all[0];
    w.minimized = true;
    w.visible = false;
    appEvents.get('second-instance')!({}, ['Abax.exe', 'abax://open']);
    expect(w.minimized).toBe(false);
    expect(w.visible).toBe(true);
    expect(w.focused).toBe(true);
  });

  it('на macOS ссылка приходит событием open-url и тоже поднимает окно', async () => {
    await loadMain();
    const w = FakeWindow.all[0];
    w.minimized = true;
    const preventDefault = vi.fn();
    appEvents.get('open-url')!({ preventDefault }, 'abax://open');
    expect(preventDefault).toHaveBeenCalled();
    expect(w.minimized).toBe(false);
    expect(w.focused).toBe(true);
  });

  it('ошибки рендерера пишутся в консоль main-процесса', async () => {
    await loadMain();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const w = FakeWindow.all[0];
    w.listeners.get('did-fail-load')!({}, -6, 'ERR', 'http://x');
    w.listeners.get('render-process-gone')!({}, { reason: 'crashed' });
    w.listeners.get('console-message')!({}, 1, 'info', 1, 'a.js'); // info — не логируем
    w.listeners.get('console-message')!({}, 2, 'boom', 7, 'a.js');
    expect(err.mock.calls.map(c => c.join(' '))).toEqual([
      '[doska] did-fail-load: -6 ERR http://x',
      '[doska] renderer gone: crashed',
      '[doska:renderer] boom (a.js:7)',
    ]);
    err.mockRestore();
  });

  it('при падении рендерера перезагружает окно и пишет событие в userData/logs/electron.log', async () => {
    await loadMain({ packaged: true });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const w = FakeWindow.all[0];
    expect(w.loadCalls).toBe(1);
    w.listeners.get('render-process-gone')!({}, { reason: 'oom', exitCode: -1 });
    expect(w.loadCalls).toBe(2);
    const logPath = path.join(userData, 'logs', 'electron.log');
    expect(fs.existsSync(logPath)).toBe(true);
    const logText = fs.readFileSync(logPath, 'utf8');
    expect(logText).toContain('render-process-gone');
    expect(logText).toContain('"reason":"oom"');
    err.mockRestore();
  });

  it('обрабатывает падение GPU, Ctrl+Shift+I и флаг disable-gpu.flag при старте', async () => {
    fakeElectron.app.disableHardwareAcceleration.mockClear();
    fs.writeFileSync(path.join(userData, 'disable-gpu.flag'), '1\n', 'utf8');
    await loadMain({ packaged: true });
    expect(fakeElectron.app.disableHardwareAcceleration).toHaveBeenCalledTimes(1);

    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const w = FakeWindow.all[0];
    appEvents.get('child-process-gone')!({}, { type: 'GPU', reason: 'crashed', exitCode: 1 });
    expect(w.webContents.invalidate).toHaveBeenCalledTimes(1);

    const preventDefault = vi.fn();
    w.listeners.get('before-input-event')!({ preventDefault }, { type: 'keyDown', control: true, shift: true, key: 'I' });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(w.webContents.toggleDevTools).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });

  it('окно демонстрации: без меню и троттлинга, перекрытое окно продолжает рисоваться', async () => {
    await loadMain();
    expect(fakeElectron.app.commandLine.appendSwitch).toHaveBeenCalledWith('disable-features', 'CalculateNativeWinOcclusion');
    const w = FakeWindow.all[0];
    const r = w.openHandler!({ frameName: 'doska-present' });
    expect(r).toMatchObject({ action: 'allow', overrideBrowserWindowOptions: { webPreferences: { backgroundThrottling: false } } });
    const child = { removeMenu: vi.fn() };
    w.listeners.get('did-create-window')!(child, { frameName: 'doska-present' });
    expect(child.removeMenu).toHaveBeenCalled();
    // прочие окна — как раньше
    expect(w.openHandler!({ frameName: '' })).toEqual({ action: 'allow' });
    const other = { removeMenu: vi.fn() };
    w.listeners.get('did-create-window')!(other, { frameName: '' });
    expect(other.removeMenu).not.toHaveBeenCalled();
  });

  it('внешние ссылки открываются в браузере системы', async () => {
    await loadMain();
    const w = FakeWindow.all[0];
    fakeElectron.shell.openExternal.mockClear();
    expect(w.openHandler!({ url: 'https://github.com/MotoIlyuha/Doska', frameName: '' })).toEqual({ action: 'deny' });
    expect(fakeElectron.shell.openExternal).toHaveBeenCalledWith('https://github.com/MotoIlyuha/Doska');
    // окно демонстрации и about:blank — по-прежнему окна приложения
    expect(w.openHandler!({ url: 'about:blank', frameName: '' })).toEqual({ action: 'allow' });
    expect(w.openHandler!({ url: 'about:blank', frameName: 'doska-present' })).toMatchObject({ action: 'allow' });
    expect(fakeElectron.shell.openExternal).toHaveBeenCalledTimes(1);
  });

  it('закрытие всех окон завершает приложение', async () => {
    await loadMain();
    appEvents.get('window-all-closed')!();
    expect(fakeElectron.app.quit).toHaveBeenCalled();
  });
});

describe('сведения о приложении', () => {
  beforeEach(() => loadMain({ packaged: true }));

  it('ОС и переносная ли версия - для выбора файла обновления', async () => {
    const was = process.env.PORTABLE_EXECUTABLE_FILE;
    try {
      delete process.env.PORTABLE_EXECUTABLE_FILE;
      expect(await invoke('app:info')).toEqual({ platform: process.platform, portable: false });
      // переносной exe electron-builder запускает приложение с путём к себе в окружении
      process.env.PORTABLE_EXECUTABLE_FILE = 'D:\\Abax.2.1.0.exe';
      expect(await invoke('app:info')).toEqual({ platform: process.platform, portable: true });
    } finally {
      if (was === undefined) delete process.env.PORTABLE_EXECUTABLE_FILE;
      else process.env.PORTABLE_EXECUTABLE_FILE = was;
    }
  });
});

describe('иконка окна', () => {
  beforeEach(() => loadMain({ packaged: true }));

  it('свои цвета логотипа: PNG ставится всем окнам и тем, что откроются потом; не PNG - отказ', async () => {
    const win = FakeWindow.all[0];
    expect(await invoke('app:setIcon', 'data:image/png;base64,AAAA')).toBe(true);
    expect(win.icon).toEqual(expect.objectContaining({ url: 'data:image/png;base64,AAAA' }));
    const later = new FakeWindow({});
    (appEvents.get('browser-window-created') as unknown as (e: unknown, w: FakeWindow) => void)({}, later);
    expect(later.icon).toEqual(expect.objectContaining({ url: 'data:image/png;base64,AAAA' }));

    for (const bad of [42, 'data:image/svg+xml,<svg/>', 'data:image/png;base64,', `data:image/png;base64,${'A'.repeat(3 * 1024 * 1024)}`]) {
      expect(await invoke('app:setIcon', bad)).toBe(false);
    }
    expect(win.icon).toEqual(expect.objectContaining({ url: 'data:image/png;base64,AAAA' }));
  });
});

describe('хранение проектов', () => {
  beforeEach(() => loadMain());

  const project = (id: string, updatedAt: number, pages = 1) => ({
    id, name: `P-${id}`, createdAt: 1, updatedAt,
    pages: Array.from({ length: pages }, (_, i) => ({ id: `${id}${i}`, name: 'x', grid: 'square', elements: [] })),
  });

  it('save → list → load → delete', async () => {
    await invoke('boards:save', project('a', 1));
    await invoke('boards:save', project('b', 5, 2));
    expect(await invoke('boards:list')).toEqual([
      { id: 'b', name: 'P-b', createdAt: 1, updatedAt: 5, pageCount: 2 },
      { id: 'a', name: 'P-a', createdAt: 1, updatedAt: 1, pageCount: 1 },
    ]);
    expect((await invoke('boards:load', 'b')).pages).toHaveLength(2);
    await invoke('boards:delete', 'b');
    expect((await invoke('boards:list')).map((m: { id: string }) => m.id)).toEqual(['a']);
    expect(await invoke('boards:load', 'b')).toBeNull();
    await invoke('boards:delete', 'нет'); // несуществующий — без ошибки
  });

  it('закреплённый в избранном проект отмечен в списке', async () => {
    await invoke('boards:save', { ...project('a', 1), pinned: true });
    await invoke('boards:save', project('b', 5));
    expect(await invoke('boards:list')).toEqual([
      { id: 'b', name: 'P-b', createdAt: 1, updatedAt: 5, pageCount: 1 },
      { id: 'a', name: 'P-a', createdAt: 1, updatedAt: 1, pageCount: 1, pinned: true },
    ]);
  });

  it('иконка проекта - в списке; пустая или не строка не попадает', async () => {
    await invoke('boards:save', { ...project('a', 1), icon: '🚀' });
    await invoke('boards:save', { ...project('b', 2), icon: '' });
    await invoke('boards:save', { ...project('c', 3), icon: 42 });
    expect(await invoke('boards:list')).toEqual([
      { id: 'c', name: 'P-c', createdAt: 1, updatedAt: 3, pageCount: 1 },
      { id: 'b', name: 'P-b', createdAt: 1, updatedAt: 2, pageCount: 1 },
      { id: 'a', name: 'P-a', createdAt: 1, updatedAt: 1, pageCount: 1, icon: '🚀' },
    ]);
  });

  it('запись атомарна: временный файл не остаётся', async () => {
    await invoke('boards:save', project('a', 1));
    const files = fs.readdirSync(path.join(userData, 'boards'));
    expect(files).toEqual(['a.json']);
  });

  it('boards:save-json сохраняет готовую JSON-строку, сериализует параллельные записи и отклоняет невалидный аргумент', async () => {
    await invoke('boards:save-json', 'j', JSON.stringify(project('j', 9, 2)));
    expect(await invoke('boards:list')).toEqual([
      { id: 'j', name: 'P-j', createdAt: 1, updatedAt: 9, pageCount: 2 },
    ]);
    expect((await invoke('boards:load', 'j')).pages).toHaveLength(2);

    await Promise.all([
      invoke('boards:save-json', 'j', JSON.stringify(project('j', 10, 1))),
      invoke('boards:save-json', 'j', JSON.stringify(project('j', 11, 3))),
    ]);
    expect(fs.readdirSync(path.join(userData, 'boards'))).toEqual(['j.json']);
    expect((await invoke('boards:load', 'j')).updatedAt).toBe(11);

    await expect(invoke('boards:save-json', 'j', null)).rejects.toThrow('Invalid board payload');
    await expect(invoke('boards:save-json', 123, '{}')).rejects.toThrow('Invalid board payload');
  });

  it('id очищается от опасных символов', async () => {
    await invoke('boards:save', { ...project('x', 1), id: '../../evil' });
    expect(fs.readdirSync(path.join(userData, 'boards'))).toEqual(['evil.json']);
    expect(fs.existsSync(path.join(userData, '..', 'evil.json'))).toBe(false);
  });

  it('битые и посторонние файлы пропускаются, старые доски без страниц считаются одной', async () => {
    const dir = path.join(userData, 'boards');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'broken.json'), '{oops');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'hi');
    fs.writeFileSync(path.join(dir, 'old.json'), JSON.stringify({ id: 'old', name: 'Старая', createdAt: 1, updatedAt: 2, elements: [] }));
    expect(await invoke('boards:list')).toEqual([{ id: 'old', name: 'Старая', createdAt: 1, updatedAt: 2, pageCount: 1 }]);
    expect(await invoke('boards:load', 'broken')).toBeNull();
  });
});

describe('диалоги файлов', () => {
  beforeEach(() => loadMain());

  it('pdf:pick - отмена и выбор', async () => {
    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await invoke('pdf:pick')).toBeNull();
    const f = path.join(userData, 'hw.pdf');
    fs.writeFileSync(f, '%PDF-1.4');
    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [f] });
    expect(await invoke('pdf:pick')).toBe('data:application/pdf;base64,' + Buffer.from('%PDF-1.4').toString('base64'));
    expect(dialog.showOpenDialog.mock.calls[1][0].filters[0].extensions).toEqual(['pdf']);
  });

  it('image:pick - mime по расширению (jpg → jpeg)', async () => {
    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [] });
    expect(await invoke('image:pick')).toBeNull();
    for (const [ext, mime] of [['JPG', 'jpeg'], ['png', 'png'], ['webp', 'webp']]) {
      const f = path.join(userData, `pic.${ext}`);
      fs.writeFileSync(f, 'img');
      dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [f] });
      expect(await invoke('image:pick')).toBe(`data:image/${mime};base64,` + Buffer.from('img').toString('base64'));
    }
  });

  it('export:png - отмена и запись файла', async () => {
    const dataUrl = 'data:image/png;base64,' + Buffer.from('PNGDATA').toString('base64');
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: true });
    expect(await invoke('export:png', { dataUrl, name: 'a.png' })).toBe(false);
    const out = path.join(userData, 'out.png');
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: out });
    expect(await invoke('export:png', { dataUrl, name: 'Доска.png' })).toBe(true);
    expect(fs.readFileSync(out, 'utf8')).toBe('PNGDATA');
    expect(dialog.showSaveDialog.mock.calls[1][0].defaultPath).toBe('Доска.png');
  });
});

describe('совместная работа', () => {
  beforeEach(async () => {
    await handlers.get('share:stop')?.({});
    await loadMain();
  });

  it('выключено: статус и права', async () => {
    expect(await invoke('share:status')).toEqual({ active: false });
    expect(await invoke('share:setRights', { uid: 1, patch: { all: 'edit' } })).toEqual({ ok: false, error: 'Совместная работа выключена' });
    expect(await invoke('share:openTestWindow')).toEqual({ ok: false });
  });

  it('запуск, повторный запуск, тестовое окно гостя и остановка', async () => {
    const r = await invoke('share:start');
    expect(r).toMatchObject({ ok: true, maxEditors: 4, users: [] });
    // порт могли занять параллельные тесты (временные порты из того же диапазона) — тогда берётся ближайший свободный
    expect(r.port).toBeGreaterThanOrEqual(Number(process.env.DOSKA_SHARE_PORT));
    expect(r.port).toBeLessThan(Number(process.env.DOSKA_SHARE_PORT) + 20);
    expect(r.code).toMatch(/^[A-Z0-9]{8}$/) // D5: 8 символов из криптостойкого генератора (было 6 из Math.random);
    expect(r.hostKey).toEqual(expect.any(String));
    expect(r.url).toBe(`http://${r.url.split('//')[1].split(':')[0]}:${r.port}/?room=${r.code}`);
    expect(await invoke('share:start')).toMatchObject({ ok: true, code: r.code }); // тот же сервер
    expect(await invoke('share:status')).toMatchObject({ active: true, code: r.code });

    expect(await invoke('share:openTestWindow')).toEqual({ ok: true });
    expect(FakeWindow.all.at(-1)!.url).toBe(`http://127.0.0.1:${r.port}/?room=${r.code}&name=${encodeURIComponent('Тест-гость')}`);

    // гость подключается — автор может выдать ему права
    const ws = new WebSocket(`ws://127.0.0.1:${r.port}/ws?code=${r.code}`);
    await new Promise(res => { ws.onmessage = res; });
    expect(await invoke('share:setRights', { uid: 1, patch: { all: 'edit' } })).toEqual({ ok: true });
    expect((await invoke('share:status')).users[0].rights.default).toBe('edit');
    ws.close();

    expect(await invoke('share:stop')).toEqual({ ok: true });
    expect(await invoke('share:status')).toEqual({ active: false });
  });

  it('занятый порт - берётся следующий свободный', async () => {
    const busy = Number(process.env.DOSKA_SHARE_PORT);
    // порт мог уже занять чужой соединяющийся сокет (параллельные тесты) — для проверки это то же самое «занят»
    const blocker = net.createServer();
    await new Promise<void>(r => { blocker.once('listening', () => r()); blocker.once('error', () => r()); blocker.listen(busy); });
    try {
      const r = await invoke('share:start');
      expect(r.ok).toBe(true);
      expect(r.port).toBeGreaterThan(busy);
    } finally {
      await invoke('share:stop');
      blocker.close();
    }
  });
});

describe('совместная работа через интернет', () => {
  const { createRelay } = require('../../relay/server.cjs');
  let relay: any;

  beforeEach(async () => {
    await handlers.get('share:stop')?.({});
    process.env.DOSKA_RELAY_URL = ''; // без адреса по умолчанию из package.json
    delete process.env.DOSKA_GUEST_URL;
    await loadMain();
  });
  afterAll(async () => { await relay?.close(); delete process.env.DOSKA_RELAY_URL; });

  it('без запущенной совместной работы и без адреса ретранслятора - понятные ошибки', async () => {
    expect(await invoke('share:cloudStart')).toEqual({ ok: false, error: 'Совместная работа выключена' });
    await invoke('share:start');
    expect(await invoke('share:cloudStart')).toEqual({ ok: false, error: 'Не указан адрес ретранслятора' });
    expect(await invoke('share:cloudStart', { relayUrl: 'ws://relay.example.com' })).toEqual({ ok: false, error: 'Адрес ретранслятора должен начинаться с wss://' });
    expect((await invoke('share:status')).cloud).toBeNull();
  });

  it('ретранслятор недоступен - ошибка, облако не запущено', async () => {
    await invoke('share:start');
    expect(await invoke('share:cloudStart', { relayUrl: 'ws://127.0.0.1:1' })).toEqual({ ok: false, error: 'Не удалось подключиться к ретранслятору' });
    expect((await invoke('share:status')).cloud).toBeNull();
  });

  it('запуск: ссылка для гостей, статус, повторный запуск, остановка вместе с совместной работой', async () => {
    relay ??= await createRelay({ port: 0, host: '127.0.0.1', statsIntervalMs: 0, log: () => {} });
    process.env.DOSKA_GUEST_URL = 'https://pages.example/Abax/v/9.9.9/';
    await loadMain();
    await invoke('share:start');
    const r = await invoke('share:cloudStart', { relayUrl: `ws://127.0.0.1:${relay.port}/` });
    expect(r.ok).toBe(true);
    expect(r.cloud).toMatchObject({ state: 'online', guests: 0, error: null, relayUrl: `ws://127.0.0.1:${relay.port}` });
    const hash = new URLSearchParams(r.cloud.url.split('#')[1]);
    expect(r.cloud.url.startsWith('https://pages.example/Abax/v/9.9.9/#')).toBe(true);
    expect(hash.get('relay')).toBe(`ws://127.0.0.1:${relay.port}`);
    expect(hash.get('r')).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(Buffer.from(hash.get('k')!, 'base64url')).toHaveLength(32); // ключ шифрования — только в якоре
    expect(relay.stats().rooms).toBe(1);

    // повторный запуск не открывает вторую комнату
    expect((await invoke('share:cloudStart')).cloud.url).toBe(r.cloud.url);
    expect((await invoke('share:status')).cloud.url).toBe(r.cloud.url);
    expect(relay.stats().rooms).toBe(1);

    await invoke('share:stop');
    expect(await invoke('share:status')).toEqual({ active: false });
    await new Promise<void>(res => { const t = setInterval(() => { if (relay.stats().rooms === 0) { clearInterval(t); res(); } }, 10); });
  });

  it('адрес по умолчанию - из DOSKA_RELAY_URL; share:cloudStop закрывает только облачную комнату', async () => {
    relay ??= await createRelay({ port: 0, host: '127.0.0.1', statsIntervalMs: 0, log: () => {} });
    process.env.DOSKA_RELAY_URL = `ws://127.0.0.1:${relay.port}`;
    await loadMain();
    await invoke('share:start');
    const r = await invoke('share:cloudStart');
    expect(r.ok).toBe(true);
    // ссылка по умолчанию ведёт на сборку этой версии на GitHub Pages
    const version = require('../../package.json').version;
    expect(r.cloud.url.startsWith(`https://motoilyuha.github.io/Abax/v/${version}/#`)).toBe(true);
    expect(await invoke('share:cloudStop')).toEqual({ ok: true });
    const status = await invoke('share:status');
    expect(status.active).toBe(true);
    expect(status.cloud).toBeNull();
    await invoke('share:stop');
  });
});

describe('preload', () => {
  it('пробрасывает API в окно через contextBridge', () => {
    delete require.cache[PRELOAD];
    require(PRELOAD);
    const [name, api] = fakeElectron.contextBridge.exposeInMainWorld.mock.calls[0];
    expect(name).toBe('doskaAPI');
    expect(Object.keys(api).sort()).toEqual([
      'appInfo', 'copyImage', 'copyText', 'exportPng', 'list', 'load', 'mathModelCancel', 'mathModelFile', 'mathModelRemove', 'mathModelStatus', 'mathModelStoredBytes', 'mathModelWasm', 'pickImage', 'pickPdf', 'remove', 'save', 'saveJson', 'setAppIcon',
      'shareCloudStart', 'shareCloudStop', 'shareOpenTestWindow', 'shareSetRights', 'shareStart', 'shareStatus', 'shareStop',
    ]);
    api.save({ id: 'x' });
    api.saveJson('x', '{"id":"x"}');
    api.exportPng('data:', 'a.png');
    api.shareSetRights(3, { all: 'edit' });
    api.appInfo();
    api.setAppIcon('data:image/png;base64,AA');
    api.shareCloudStart({ relayUrl: 'wss://r.example' });
    api.shareCloudStop();
    api.mathModelStoredBytes();
    api.mathModelCancel();
    api.mathModelRemove();
    expect(fakeElectron.ipcRenderer.invoke.mock.calls).toEqual([
      ['boards:save', { id: 'x' }],
      ['boards:save-json', 'x', '{"id":"x"}'],
      ['export:png', { dataUrl: 'data:', name: 'a.png' }],
      ['share:setRights', { uid: 3, patch: { all: 'edit' } }],
      ['app:info'],
      ['app:setIcon', 'data:image/png;base64,AA'],
      ['share:cloudStart', { relayUrl: 'wss://r.example' }],
      ['share:cloudStop'],
      ['math-model:stored-bytes'],
      ['math-model:cancel'],
      ['math-model:remove'],
    ]);
  });
});

describe('адреса комнаты в локальной сети и код комнаты (Ночь №6, D4/D5)', () => {
  const lan = require('../../electron/lan.cjs');
  it('обычная сеть - первой, виртуальные адаптеры и 169.254 - после, loopback не выдаётся за адрес для гостей', () => {
    const ifaces = {
      'vEthernet (WSL)': [{ family: 'IPv4', address: '172.20.0.1', internal: false }],
      lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
      'Wi-Fi': [{ family: 'IPv4', address: '192.168.1.23', internal: false }, { family: 'IPv6', address: 'fe80::1', internal: false }],
      Ethernet: [{ family: 'IPv4', address: '169.254.3.4', internal: false }],
    };
    expect(lan.lanAddresses(ifaces).map((a: any) => [a.iface, a.kind])).toEqual([
      ['Wi-Fi', 'lan'], ['vEthernet (WSL)', 'virtual'], ['Ethernet', 'link-local'], ['lo', 'loopback'],
    ]);
    const r = lan.shareUrls(ifaces, 4826, 'ABCD1234');
    expect(r).toMatchObject({ url: 'http://192.168.1.23:4826/?room=ABCD1234', localOnly: false });
    expect(r.urls.map((u: any) => u.address)).toEqual(['192.168.1.23', '172.20.0.1', '169.254.3.4']);
  });
  it('без сети - localOnly: 127.0.0.1 только для этого компьютера', () => {
    expect(lan.shareUrls({ lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }] }, 4826, 'X'))
      .toEqual({ url: 'http://127.0.0.1:4826/?room=X', urls: [], localOnly: true });
  });
  it('код комнаты: 8 символов A–Z0–9, без смещения (байты ≥ 252 пропускаются)', () => {
    for (let i = 0; i < 50; i++) expect(lan.newRoomCode()).toMatch(/^[A-Z0-9]{8}$/);
    // подмена генератора: 252..255 отбрасываются, 0 → A, 35 → 9
    let n = 0;
    const fake = (len: number) => Buffer.from(Array.from({ length: len }, () => [255, 252, 0, 35][n++ % 4]));
    expect(lan.newRoomCode(4, fake)).toBe('A9A9');
  });
});

describe('сборка Electron (electron-builder.yml)', () => {
  const ROOT = path.resolve(path.dirname(MAIN), '..');

  function readBuilderFiles(): string[] {
    const lines = fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8').split(/\r?\n/);
    const rules: string[] = [];
    let inFiles = false;
    for (const line of lines) {
      if (!inFiles) {
        if (/^files:\s*$/.test(line)) inFiles = true;
        continue;
      }
      if (/^\S/.test(line)) break;
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const match = /^-\s+(.+?)\s*$/.exec(trimmed);
      if (match) rules.push(match[1].replace(/^(['"])(.*)\1$/, '$2'));
    }
    return rules;
  }

  function globToRegExp(pattern: string): RegExp {
    let re = '';
    for (let i = 0; i < pattern.length; i++) {
      if (pattern.startsWith('**/', i)) {
        re += '(?:.*/)?';
        i += 2;
      } else if (pattern.startsWith('/**', i)) {
        re += '(?:/.*)?';
        i += 2;
      } else if (pattern.startsWith('**', i)) {
        re += '.*';
        i += 1;
      } else if (pattern[i] === '*') {
        re += '[^/]*';
      } else if (pattern[i] === '?') {
        re += '[^/]';
      } else {
        re += pattern[i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
      }
    }
    return new RegExp(`^${re}$`);
  }

  function isPackagedFile(relPath: string, rules: string[]): boolean {
    let included = false;
    for (const rule of rules) {
      const negated = rule.startsWith('!');
      const pattern = negated ? rule.slice(1) : rule;
      if (globToRegExp(pattern).test(relPath)) included = !negated;
    }
    return included;
  }

  function localRequires(absPath: string): string[] {
    const source = ts.createSourceFile(absPath, fs.readFileSync(absPath, 'utf8'), ts.ScriptTarget.Latest, true);
    const out: string[] = [];
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'require' &&
        node.arguments.length >= 1 &&
        ts.isStringLiteralLike(node.arguments[0]) &&
        node.arguments[0].text.startsWith('.')
      ) {
        out.push(node.arguments[0].text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return out;
  }

  function resolveLocalFile(fromFile: string, specifier: string): string | null {
    const base = path.resolve(path.dirname(fromFile), specifier);
    const candidates = [base, `${base}.cjs`, `${base}.js`, `${base}.json`, path.join(base, 'index.cjs'), path.join(base, 'index.js')];
    return candidates.find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile()) ?? null;
  }

  it('все локальные модули и JSON, загружаемые из electron/, попадают в app.asar', () => {
    const rules = readBuilderFiles();
    expect(rules.length).toBeGreaterThan(0);

    const electronDir = path.join(ROOT, 'electron');
    const queue = fs.readdirSync(electronDir)
      .filter(name => name.endsWith('.cjs') || name.endsWith('.js'))
      .map(name => path.join(electronDir, name));
    const visited = new Set<string>();
    const missingFromDisk: string[] = [];
    const missingFromPack: string[] = [];

    while (queue.length > 0) {
      const current = queue.pop()!;
      if (visited.has(current)) continue;
      visited.add(current);
      const fromRel = path.relative(ROOT, current).replaceAll('\\', '/');
      if (!isPackagedFile(fromRel, rules)) missingFromPack.push(fromRel);

      for (const specifier of localRequires(current)) {
        const resolved = resolveLocalFile(current, specifier);
        if (!resolved) {
          missingFromDisk.push(`${fromRel} -> ${specifier}`);
          continue;
        }
        const targetRel = path.relative(ROOT, resolved).replaceAll('\\', '/');
        if (!isPackagedFile(targetRel, rules)) missingFromPack.push(`${fromRel} -> ${targetRel}`);
        if (resolved.endsWith('.cjs') || resolved.endsWith('.js')) queue.push(resolved);
      }
    }

    expect(missingFromDisk).toEqual([]);
    expect(missingFromPack).toEqual([]);
  });

  it('все явно перечисленные в electron-builder.yml исходные файлы существуют на диске', () => {
    const rules = readBuilderFiles();
    const missing = rules
      .filter(rule => !rule.startsWith('!') && !/[*?]/.test(rule) && !rule.startsWith('dist/'))
      .filter(rel => !fs.existsSync(path.join(ROOT, rel)));
    expect(missing).toEqual([]);
  });

  it('исключает страницы сайта, promo и math-model, но сохраняет доску, шрифты и WASM', () => {
    const rules = readBuilderFiles();
    expect(isPackagedFile('dist/index.html', rules)).toBe(true);
    expect(isPackagedFile('dist/assets/ort-wasm-simd-threaded-qh98TCA_.wasm', rules)).toBe(true);
    expect(isPackagedFile('dist/board-fonts/fonts.css', rules)).toBe(true);
    for (const excluded of [
      'dist/math-model/rev/encoder.onnx',
      'dist/landing/index.html',
      'dist/promo/hero-dark.mp4',
      'dist/plans/index.html',
      'dist/contacts/index.html',
      'dist/offer/index.html',
      'dist/terms/index.html',
      'dist/privacy/index.html',
    ]) {
      expect(isPackagedFile(excluded, rules), excluded).toBe(false);
    }
  });

  it('в dependencies package.json остаётся только ws (фронтенд-пакеты не дублируются в app.asar)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies ?? {})).toEqual(['ws']);
  });
});

describe('модель распознавания формул (electron/math-model.cjs)', () => {
  const { resolveMathModelWasmPath } = require('../../electron/math-model.cjs');

  it('берёт обычный ort-wasm-simd-threaded*.wasm из dist/assets и игнорирует .jsep/.asyncify', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abax-assets-'));
    try {
      fs.writeFileSync(path.join(dir, 'ort-wasm-simd-threaded.jsep-aaa.wasm'), 'jsep');
      fs.writeFileSync(path.join(dir, 'ort-wasm-simd-threaded.asyncify-bbb.wasm'), 'asyncify');
      const expected = path.join(dir, 'ort-wasm-simd-threaded-qh98TCA_.wasm');
      fs.writeFileSync(expected, 'plain');
      expect(await resolveMathModelWasmPath(dir)).toBe(expected);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
