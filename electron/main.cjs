const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage, clipboard, session, systemPreferences } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const fss = require('fs');
const { createShareServer, MAX_EDITORS } = require('./share.cjs');
const { createCloudLink, normalizeRelayUrl, cloudGuestUrl } = require('./cloud-link.cjs');

const isDev = !app.isPackaged;
const TRUSTED_MEDIA_HOSTS = new Set(['board.abaxboard.ru', 'abaxboard.ru', 'tutor.abaxboard.ru']);

function isTrustedMediaOrigin(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  if (rawUrl.startsWith('file://')) return true;
  try {
    const u = new URL(rawUrl);
    if (u.protocol === 'https:' && TRUSTED_MEDIA_HOSTS.has(u.hostname)) return true;
    if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true;
  } catch {
    return false;
  }
  return false;
}

function configureMediaPermissions() {
  const defaultSession = session?.defaultSession;
  if (!defaultSession) return;
  if (typeof defaultSession.setPermissionCheckHandler === 'function') {
    defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
      if (permission !== 'media') return false;
      return isTrustedMediaOrigin(requestingOrigin);
    });
  }
  if (typeof defaultSession.setPermissionRequestHandler === 'function') {
    defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      if (permission !== 'media') {
        callback(false);
        return;
      }
      const originUrl = details?.requestingUrl || webContents?.getURL?.() || '';
      if (!isTrustedMediaOrigin(originUrl)) {
        callback(false);
        return;
      }
      if (process.platform === 'darwin' && typeof systemPreferences?.askForMediaAccess === 'function') {
        const types = Array.isArray(details?.mediaTypes) && details.mediaTypes.length > 0 ? details.mediaTypes : ['audio'];
        const asks = [];
        if (types.includes('audio')) asks.push(systemPreferences.askForMediaAccess('microphone'));
        if (types.includes('video')) asks.push(systemPreferences.askForMediaAccess('camera'));
        Promise.all(asks).then(
          (results) => callback(results.every(Boolean)),
          () => callback(false),
        );
        return;
      }
      callback(true);
    });
  }
}

// Схема ссылки abax:// — кнопка «Открыть в приложении» на сайте запускает установленную
// Abax (или поднимает уже открытое окно). Схему регистрирует установщик (electron-builder.yml)
// и registerProtocol ниже; на Windows аргумент со ссылкой приходит в process.argv или
// в событие second-instance, на macOS — в open-url.
const PROTOCOL = 'abax';
const PROTOCOL_PREFIX = `${PROTOCOL}://`;

// Приложение называлось Doska, папка профиля по умолчанию идёт от названия (productName).
// Проекты (boards/) и настройки (Local Storage) остаются в прежней папке, иначе после
// обновления до Abax пользователь увидел бы пустой список проектов.
const userDataOverride = app.commandLine.getSwitchValue?.('user-data-dir');
app.setPath('userData', userDataOverride ? path.resolve(userDataOverride) : path.join(app.getPath('appData'), 'Doska'));

// Окно демонстрации показывают в видеозвонке, часто спрятанным за основным окном.
// Иначе Chromium на Windows считает перекрытое окно скрытым и перестаёт его рисовать —
// ученик видит застывшую картинку.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

/** Имя окна демонстрации (window.open в src/present.ts). */
const PRESENT_FRAME = 'doska-present';

/** Главное окно. Одно на процесс: запуск по ссылке поднимает его, а не открывает второе. */
let mainWindow = null;
require('./math-model.cjs').registerMathModel((event) =>
  event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame);
/** Ссылка, пришедшая до готовности приложения (macOS присылает open-url раньше whenReady). */
let pendingLink = null;
/** Оставляем только ссылки нашей схемы: чужой протокол в argv ничего не должен запускать. */
const protocolUrl = argv => argv.find(a => typeof a === 'string' && a.startsWith(PROTOCOL_PREFIX)) || null;
// Запуск по ссылке с нуля (Windows/Linux): система передаёт её в argv.
pendingLink = protocolUrl(process.argv);

async function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    frame: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: ['--abax-window-titlebar'],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow = win;
  const publishMaximized = () => win.webContents.send('window:maximized', win.isMaximized());
  win.on('maximize', publishMaximized);
  win.on('unmaximize', publishMaximized);
  win.maximize();
  win.show();
  if (isDev) {
    win.loadURL('http://localhost:5173');
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html')).catch(err => {
      console.error('[doska] loadFile failed:', err);
      dialog.showErrorBox('Abax - ошибка загрузки', String(err));
    });
  }
  // окно демонстрации: без меню и без троттлинга — оно почти всегда в фоне
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    // внешние ссылки (раздел «О проекте») — в браузере системы, а не в окне с нашим preload
    if (frameName !== PRESENT_FRAME && /^https?:\/\//.test(url ?? '')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    if (frameName !== PRESENT_FRAME) return { action: 'allow' };
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        frame: true,
        autoHideMenuBar: true,
        backgroundColor: '#ffffff',
        minWidth: 320,
        minHeight: 200,
        webPreferences: { backgroundThrottling: false },
      },
    };
  });
  win.webContents.on('did-create-window', (child, { frameName }) => {
    if (frameName === PRESENT_FRAME) child.removeMenu();
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`[doska] did-fail-load: ${code} ${desc} ${url}`);
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('[doska] renderer gone:', details.reason);
  });
  win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    if (level >= 2) console.error(`[doska:renderer] ${message} (${sourceId}:${line})`);
  });
}

/** Поднять главное окно поверх остальных; если его уже закрыли — создать заново. */
function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady()) void createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

/** abax://open — открыть приложение. Пока других команд у схемы нет. */
function handleProtocolUrl(url) {
  if (!url || !url.startsWith(PROTOCOL_PREFIX)) return;
  // Ссылка может прийти раньше whenReady (macOS open-url, второй экземпляр при запуске).
  if (!app.isReady()) { pendingLink = url; return; }
  pendingLink = null;
  focusMainWindow();
}

/**
 * Регистрирует схему abax://. Установщик делает это сам (protocols в electron-builder.yml),
 * но при переносной сборке и запуске из исходников регистрируем вручную: иначе кнопка на
 * сайте не нашла бы приложение.
 */
function registerProtocol() {
  if (process.platform !== 'win32') {
    app.setAsDefaultProtocolClient(PROTOCOL);
    return;
  }
  // Переносной exe распаковывается во временную папку: регистрировать нужно сам файл,
  // а не временную копию, которая исчезнет после закрытия.
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  if (app.isPackaged && portable) {
    app.setAsDefaultProtocolClient(PROTOCOL, portable);
  } else if (!app.isPackaged && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
  } else {
    app.setAsDefaultProtocolClient(PROTOCOL);
  }
}

// Второй экземпляр не нужен: ссылка из браузера должна поднять уже запущенную доску.
// Без блокировки система открыла бы ещё одно окно со своим хранилищем.
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
else {
  app.on('second-instance', (_e, argv) => {
    const link = protocolUrl(argv);
    if (link) handleProtocolUrl(link);
    else focusMainWindow();
  });
  // macOS: ссылка приходит событием, в том числе до whenReady.
  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleProtocolUrl(url);
  });
}

function boardsDir() {
  const d = path.join(app.getPath('userData'), 'boards');
  fss.mkdirSync(d, { recursive: true });
  return d;
}

ipcMain.handle('window:control', (event, action) => {
  const win = mainWindow;
  if (!win || win.isDestroyed() || event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame) return;

  switch (action) {
    case 'minimize': win.minimize(); break;
    case 'maximize':
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
      break;
    case 'close': win.close(); break;
    case 'status': return win.isMaximized();
  }
});

// ОС и переносная ли версия: обновление предлагает файл под неё (установщик или переносной exe).
// Переносной exe electron-builder распаковывает и запускает с PORTABLE_EXECUTABLE_FILE в окружении.
ipcMain.handle('app:info', async () => ({
  platform: process.platform,
  portable: !!process.env.PORTABLE_EXECUTABLE_FILE,
}));

// Свои цвета логотипа (раздел «Экспериментальные»): меняем окна и существующий ярлык Windows.
// Значок exe остаётся исходным, поэтому установщик и новые ярлыки сохраняют стандартный логотип.
let customIcon = null;
const ICON_MAX = 2 * 1024 * 1024;
ipcMain.handle('app:setIcon', async (_e, png) => {
  if (typeof png !== 'string' || !png.startsWith('data:image/png;base64,') || png.length > ICON_MAX) return false;
  const img = nativeImage.createFromDataURL(png);
  if (img.isEmpty()) return false;
  customIcon = img;
  for (const w of BrowserWindow.getAllWindows()) w.setIcon(img);
  if (process.platform === 'win32') {
    try {
      const desktop = app.getPath('desktop');
      const exe = path.resolve(app.getPath('exe')).toLowerCase();
      const iconPath = path.join(app.getPath('userData'), 'custom-app-icon.ico');
      const pngBytes = img.resize({ width: 256, height: 256 }).toPNG();
      const icoHead = Buffer.alloc(22);
      icoHead.writeUInt16LE(0, 0);
      icoHead.writeUInt16LE(1, 2);
      icoHead.writeUInt16LE(1, 4);
      icoHead.writeUInt8(0, 6); // 256 px
      icoHead.writeUInt8(0, 7);
      icoHead.writeUInt16LE(1, 10);
      icoHead.writeUInt16LE(32, 12);
      icoHead.writeUInt32LE(pngBytes.length, 14);
      icoHead.writeUInt32LE(22, 18);
      await fs.writeFile(iconPath, Buffer.concat([icoHead, pngBytes]));
      for (const name of await fs.readdir(desktop)) {
        if (!name.toLowerCase().endsWith('.lnk')) continue;
        const shortcut = path.join(desktop, name);
        try {
          const details = shell.readShortcutLink(shortcut);
          if (path.resolve(details.target).toLowerCase() !== exe) continue;
          shell.writeShortcutLink(shortcut, 'update', { ...details, icon: iconPath, iconIndex: 0 });
        } catch { /* не каждый ярлык на рабочем столе принадлежит Abax или доступен для записи */ }
      }
    } catch { /* рабочего стола или ярлыка может не быть, значок окна всё равно обновлён */ }
  }
  return true;
});
app.on('browser-window-created', (_e, win) => { if (customIcon) win.setIcon(customIcon); });

const safeId = (id) => String(id).replace(/[^a-zA-Z0-9-]/g, '');
const boardPath = (id) => path.join(boardsDir(), `${safeId(id)}.json`);

ipcMain.handle('boards:list', async () => {
  const files = await fs.readdir(boardsDir());
  const out = [];
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    try {
      const b = JSON.parse(await fs.readFile(path.join(boardsDir(), f), 'utf8'));
      out.push({
        id: b.id, name: b.name, createdAt: b.createdAt, updatedAt: b.updatedAt,
        pageCount: Array.isArray(b.pages) ? b.pages.length : 1,
        ...(b.pinned ? { pinned: true } : {}),
        ...(typeof b.icon === 'string' && b.icon ? { icon: b.icon } : {}),
      });
    } catch { /* битый файл пропускаем */ }
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out;
});


ipcMain.handle('clipboard:math-text', (event, value) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame ||
      typeof value !== 'string' || value.length > 65536) throw new Error('Не удалось скопировать формулу');
  clipboard.writeText(value);
});

ipcMain.handle('clipboard:image', (_e, dataUrl) => {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) throw new Error('Invalid image');
  const image = nativeImage.createFromDataURL(dataUrl);
  if (image.isEmpty()) throw new Error('Invalid image');
  clipboard.writeImage(image);
});

ipcMain.handle('pdf:pick', async () => {
  const r = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const buf = await fs.readFile(r.filePaths[0]);
  return 'data:application/pdf;base64,' + buf.toString('base64');
});

ipcMain.handle('image:pick', async () => {
  const r = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const buf = await fs.readFile(r.filePaths[0]);
  const ext = path.extname(r.filePaths[0]).slice(1).toLowerCase();
  const mime = ext === 'jpg' ? 'jpeg' : ext;
  return `data:image/${mime};base64,` + buf.toString('base64');
});
ipcMain.handle('boards:load', async (_e, id) => {
  try {
    return JSON.parse(await fs.readFile(boardPath(id), 'utf8'));
  } catch {
    return null;
  }
});

const boardWrites = new Map();
function writeBoardFile(id, json) {
  const key = safeId(id);
  const prev = boardWrites.get(key) || Promise.resolve();
  const task = prev.catch(() => {}).then(async () => {
    const p = boardPath(id);
    const tmp = `${p}.tmp`;
    await fs.writeFile(tmp, json, 'utf8');
    await fs.rename(tmp, p); // атомарная замена
  });
  boardWrites.set(key, task);
  return task.finally(() => {
    if (boardWrites.get(key) === task) boardWrites.delete(key);
  });
}

ipcMain.handle('boards:save', async (_e, board) => {
  await writeBoardFile(board.id, JSON.stringify(board));
});

ipcMain.handle('boards:save-json', async (_e, id, json) => {
  if (typeof id !== 'string' || typeof json !== 'string') throw new Error('Invalid board payload');
  await writeBoardFile(id, json);
});

ipcMain.handle('boards:delete', async (_e, id) => {
  const pending = boardWrites.get(safeId(id));
  if (pending) await pending.catch(() => {});
  await fs.rm(boardPath(id), { force: true });
});

ipcMain.handle('export:png', async (_e, { dataUrl, name }) => {
  const r = await dialog.showSaveDialog({
    defaultPath: name,
    filters: [{ name: 'PNG', extensions: ['png'] }],
  });
  if (r.canceled || !r.filePath) return false;
  const b64 = dataUrl.split(',')[1];
  await fs.writeFile(r.filePath, Buffer.from(b64, 'base64'));
  return true;
});

if (primaryInstance) {
  app.whenReady().then(async () => {
    configureMediaPermissions();
    registerProtocol();
    await createWindow();
    if (pendingLink) handleProtocolUrl(pendingLink);
  });
}
app.on('window-all-closed', () => app.quit());

// ----- Совместная работа -----
let share = null;
const SHARE_PORT = Number(process.env.DOSKA_SHARE_PORT || 4826);
const os = require('os');

const { shareUrls, newRoomCode } = require('./lan.cjs');

/**
 * Адреса комнаты для гостей (D4): все IPv4-интерфейсы, основной — обычная сеть; без сети — localOnly
 * (127.0.0.1 работает только на этом компьютере и за адрес для гостей не выдаётся).
 */
function shareInfo() {
  const { url, urls, localOnly } = shareUrls(os.networkInterfaces(), share.port, share.code);
  return { port: share.port, code: share.code, url, urls, localOnly, maxEditors: MAX_EDITORS, cloud: cloudInfo() };
}

// ----- Совместная работа через интернет (облачный ретранслятор relay/) -----
/**
 * Ретранслятор по умолчанию — relayUrl из package.json; DOSKA_RELAY_URL его перекрывает
 * (пустая строка — адреса по умолчанию нет, его нужно передать в share:cloudStart).
 */
const configuredRelay = require('../package.json').relayUrl || '';
const DEFAULT_RELAY_URL = process.env.DOSKA_RELAY_URL ?? (configuredRelay === 'wss://relay.95-174-92-156.sslip.io' ? 'wss://relay.abaxboard.ru' : configuredRelay);
/** Клиент доски для гостей из интернета: сборка этой же версии на GitHub Pages. */
const GUEST_BASE = process.env.DOSKA_GUEST_URL || `https://motoilyuha.github.io/Abax/v/${require('../package.json').version}/`;
let cloud = null;
/** Запуск в процессе: повторные вызовы ждут его, а не открывают вторую комнату. */
let cloudStarting = null;

function cloudInfo() {
  if (!cloud) return null;
  const s = cloud.status();
  return { state: s.state, url: s.room ? cloudGuestUrl(GUEST_BASE, s.relayUrl, s.room, s.key) : null, error: s.error, guests: s.guests, relayUrl: s.relayUrl };
}

function stopCloud() {
  if (cloud) { cloud.stop(); cloud = null; }
}

async function startCloud(relayInput) {
  let relayUrl;
  try {
    relayUrl = normalizeRelayUrl(relayInput || DEFAULT_RELAY_URL);
  } catch (e) {
    return { ok: false, error: relayInput || DEFAULT_RELAY_URL ? e.message : 'Не указан адрес ретранслятора' };
  }
  const link = createCloudLink({ relayUrl, attach: share.attach, refresh: share.refresh });
  try {
    await link.start();
  } catch (e) {
    link.stop();
    return { ok: false, error: e.message };
  }
  if (!share) { link.stop(); return { ok: false, error: 'Совместная работа выключена' }; }
  cloud = link;
  return { ok: true, cloud: cloudInfo() };
}

// hostKey отдаём только в ответ share:start — это секрет автора для host-подключения
ipcMain.handle('share:start', async () => {
  if (share) return { ok: true, ...shareInfo(), hostKey: share.hostKey, users: share.users() };
  // код комнаты — 8 символов из криптостойкого генератора (D5)
  const code = newRoomCode();
  // пробуем базовый порт, затем следующие — не падаем от EADDRINUSE
  for (let p = SHARE_PORT; p < SHARE_PORT + 20; p++) {
    try {
      share = await createShareServer({ port: p, code });
      break;
    } catch (e) {
      if (e.code !== 'EADDRINUSE') throw e;
    }
  }
  if (!share) return { ok: false, error: 'Не удалось найти свободный порт' };
  share.setDistDir(path.join(__dirname, '..', 'dist'));
  return { ok: true, ...shareInfo(), hostKey: share.hostKey, users: share.users() };
});

ipcMain.handle('share:stop', async () => {
  stopCloud();
  if (share) { share.close(); share = null; }
  return { ok: true };
});

// гости из интернета — в ту же комнату; сервер совместной работы должен быть уже запущен
ipcMain.handle('share:cloudStart', async (_e, opts = {}) => {
  if (!share) return { ok: false, error: 'Совместная работа выключена' };
  const st = cloud?.status().state;
  if (cloud && st !== 'failed' && st !== 'stopped') return { ok: true, cloud: cloudInfo() };
  stopCloud();
  if (!cloudStarting) cloudStarting = startCloud(opts && opts.relayUrl).finally(() => { cloudStarting = null; });
  return cloudStarting;
});

ipcMain.handle('share:cloudStop', async () => {
  stopCloud();
  return { ok: true };
});

ipcMain.handle('share:status', async () => share ? { active: true, ...shareInfo(), users: share.users() } : { active: false });

ipcMain.handle('share:setRights', async (_e, { uid, patch }) => {
  if (!share) return { ok: false, error: 'Совместная работа выключена' };
  return share.setRights(uid, patch);
});

ipcMain.handle('share:openTestWindow', async () => {
  if (!share) return { ok: false };
  const w = new BrowserWindow({
    width: 1100,
    height: 720,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  await w.loadURL(`http://127.0.0.1:${share.port}/?room=${share.code}&name=${encodeURIComponent('Тест-гость')}`);
  return { ok: true };
});
