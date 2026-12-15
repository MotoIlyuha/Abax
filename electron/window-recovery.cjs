const fs = require('fs/promises');
const fss = require('fs');
const path = require('path');

const GPU_FLAG_FILE = 'disable-gpu.flag';
const LOG_MAX_BYTES = 512 * 1024;
const RENDERER_CRASH_WINDOW_MS = 60_000;
const RENDERER_CRASH_LIMIT = 3;
const GPU_CRASH_WINDOW_MS = 120_000;
const GPU_CRASH_LIMIT = 3;
const UNRESPONSIVE_DIALOG_DELAY_MS = 15_000;
const RENAME_RETRY_DELAYS_MS = [30, 60, 120, 240];
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

/**
 * Проверяет, нужно ли отключить аппаратное ускорение GPU до app.whenReady().
 */
function shouldDisableGpu(userDataDir, env = process.env, argv = process.argv) {
  if (env && env.ABAX_DISABLE_GPU === '1') return { disabled: true, reason: 'env' };
  if (Array.isArray(argv) && argv.includes('--disable-gpu')) return { disabled: true, reason: 'cli' };
  try {
    if (userDataDir && fss.existsSync(path.join(userDataDir, GPU_FLAG_FILE))) {
      return { disabled: true, reason: 'flag' };
    }
  } catch {
    /* недоступный каталог профиля не должен мешать запуску */
  }
  return { disabled: false, reason: null };
}

/**
 * Сохраняет или удаляет флаг запуска без аппаратного ускорения GPU.
 */
function setDisableGpuFlag(userDataDir, enabled) {
  if (!userDataDir) return false;
  const flagPath = path.join(userDataDir, GPU_FLAG_FILE);
  try {
    if (enabled) {
      fss.mkdirSync(userDataDir, { recursive: true });
      fss.writeFileSync(flagPath, `${new Date().toISOString()}\n`, 'utf8');
    } else if (fss.existsSync(flagPath)) {
      fss.unlinkSync(flagPath);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Ротируемый диагностический лог main-процесса в userData/logs/electron.log.
 */
function createDiagnosticsLog(userDataDir, opts = {}) {
  const maxBytes = opts.maxBytes ?? LOG_MAX_BYTES;
  const logDir = path.join(userDataDir, 'logs');
  const logPath = path.join(logDir, 'electron.log');
  const prevPath = path.join(logDir, 'electron.log.1');

  function write(level, event, detail) {
    try {
      fss.mkdirSync(logDir, { recursive: true });
      if (fss.existsSync(logPath) && fss.statSync(logPath).size >= maxBytes) {
        try {
          fss.rmSync(prevPath, { force: true });
        } catch {
          /* старый файл может быть занят */
        }
        try {
          fss.renameSync(logPath, prevPath);
        } catch {
          /* продолжаем писать в текущий файл */
        }
      }
      const suffix = detail && Object.keys(detail).length > 0 ? ` ${JSON.stringify(detail)}` : '';
      const line = `${new Date().toISOString()} [${level}] ${event}${suffix}\n`;
      fss.appendFileSync(logPath, line, 'utf8');
    } catch {
      /* ошибки логирования не должны ронять приложение */
    }
  }

  return { logPath, write };
}

/**
 * Повторяет атомарную замену файла при временных блокировках на Windows (Defender / индексатор).
 */
async function renameWithRetry(from, to, opts = {}) {
  const renameFn = opts.rename ?? fs.rename;
  const delays = opts.delays ?? RENAME_RETRY_DELAYS_MS;
  const sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; ; attempt++) {
    try {
      await renameFn(from, to);
      return;
    } catch (error) {
      const code = error && typeof error === 'object' ? error.code : null;
      if (!RETRYABLE_RENAME_CODES.has(code) || attempt >= delays.length) throw error;
      await sleep(delays[attempt]);
    }
  }
}

function pruneWindow(timestamps, current, windowMs) {
  while (timestamps.length > 0 && current - timestamps[0] > windowMs) timestamps.shift();
}

/**
 * Управление восстановлением окна Electron при падениях рендерера, GPU и зависаниях.
 */
function createRecoveryController({
  getWindow,
  loadWindow,
  log,
  dialog,
  app,
  userDataDir,
  now = () => Date.now(),
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  unresponsiveDelayMs = UNRESPONSIVE_DIALOG_DELAY_MS,
}) {
  const rendererCrashes = [];
  const gpuCrashes = [];
  let unresponsiveTimer = null;
  let dialogOpen = false;

  function clearUnresponsiveTimer() {
    if (unresponsiveTimer !== null) {
      clearTimeoutFn(unresponsiveTimer);
      unresponsiveTimer = null;
    }
  }

  function relaunchWithoutGpu() {
    setDisableGpuFlag(userDataDir, true);
    log.write('warn', 'relaunch-without-gpu', { flag: GPU_FLAG_FILE });
    app.relaunch?.();
    if (typeof app.exit === 'function') app.exit(0);
    else app.quit?.();
  }

  async function showDialog(win, options) {
    if (dialogOpen || typeof dialog?.showMessageBox !== 'function') return null;
    dialogOpen = true;
    try {
      if (win && !win.isDestroyed()) return await dialog.showMessageBox(win, options);
      return await dialog.showMessageBox(options);
    } catch {
      return null;
    } finally {
      dialogOpen = false;
    }
  }

  function onRenderProcessGone(win, details) {
    const reason = details?.reason || 'unknown';
    const exitCode = details?.exitCode;
    log.write('error', 'render-process-gone', { reason, exitCode });
    if (reason === 'clean-exit' || !win || win.isDestroyed()) {
      return { action: 'ignored', count: rendererCrashes.length };
    }
    const ts = now();
    pruneWindow(rendererCrashes, ts, RENDERER_CRASH_WINDOW_MS);
    rendererCrashes.push(ts);

    if (rendererCrashes.length < RENDERER_CRASH_LIMIT) {
      log.write('warn', 'renderer-auto-reload', { attempt: rendererCrashes.length, reason });
      void Promise.resolve(loadWindow(win)).catch(() => {});
      return { action: 'reload', count: rendererCrashes.length };
    }

    log.write('error', 'renderer-crash-loop', { count: rendererCrashes.length, reason });
    void showDialog(win, {
      type: 'error',
      title: 'Abax - сбой окна',
      message: 'Окно Abax неожиданно закрылось несколько раз подряд.',
      detail: `Причина: ${reason}. Подробности записаны в журнал: ${log.logPath}`,
      buttons: ['Перезагрузить', 'Перезапустить без ускорения GPU', 'Закрыть'],
      defaultId: 0,
      cancelId: 2,
    }).then((result) => {
      if (!result || win.isDestroyed()) return;
      if (result.response === 0) {
        rendererCrashes.length = 0;
        void Promise.resolve(loadWindow(win)).catch(() => {});
      } else if (result.response === 1) {
        relaunchWithoutGpu();
      } else if (result.response === 2) {
        win.close();
      }
    });
    return { action: 'dialog', count: rendererCrashes.length };
  }

  function onChildProcessGone(details) {
    const type = details?.type || 'unknown';
    const reason = details?.reason || 'unknown';
    const exitCode = details?.exitCode;
    log.write('error', 'child-process-gone', {
      type,
      reason,
      exitCode,
      serviceName: details?.serviceName,
      name: details?.name,
    });
    if (type !== 'GPU' || reason === 'clean-exit') {
      return { action: 'logged', count: gpuCrashes.length };
    }
    const ts = now();
    pruneWindow(gpuCrashes, ts, GPU_CRASH_WINDOW_MS);
    gpuCrashes.push(ts);
    const win = getWindow();

    if (gpuCrashes.length >= GPU_CRASH_LIMIT) {
      setDisableGpuFlag(userDataDir, true);
      log.write('warn', 'gpu-fallback-enabled', { count: gpuCrashes.length });
      if (win && !win.isDestroyed()) {
        void showDialog(win, {
          type: 'warning',
          title: 'Abax - сбой графики',
          message: 'Графический процесс Windows несколько раз аварийно завершился.',
          detail: `При следующем запуске ускорение GPU будет отключено автоматически. Журнал: ${log.logPath}`,
          buttons: ['Перезапустить без ускорения GPU', 'Перезагрузить окно', 'Позже'],
          defaultId: 0,
          cancelId: 2,
        }).then((result) => {
          if (!result || win.isDestroyed()) return;
          if (result.response === 0) relaunchWithoutGpu();
          else if (result.response === 1) void Promise.resolve(loadWindow(win)).catch(() => {});
        });
      }
      return { action: 'gpu-fallback', count: gpuCrashes.length };
    }

    if (!win || win.isDestroyed()) return { action: 'logged', count: gpuCrashes.length };
    if (gpuCrashes.length === 1 && !win.webContents.isCrashed?.()) {
      win.webContents.invalidate?.();
      log.write('warn', 'gpu-window-invalidate', { attempt: gpuCrashes.length });
      return { action: 'invalidate', count: gpuCrashes.length };
    }
    log.write('warn', 'gpu-window-reload', { attempt: gpuCrashes.length });
    void Promise.resolve(loadWindow(win)).catch(() => {});
    return { action: 'reload', count: gpuCrashes.length };
  }

  function onUnresponsive(win) {
    log.write('warn', 'renderer-unresponsive');
    clearUnresponsiveTimer();
    unresponsiveTimer = setTimeoutFn(() => {
      unresponsiveTimer = null;
      if (!win || win.isDestroyed()) return;
      log.write('error', 'renderer-unresponsive-dialog');
      void showDialog(win, {
        type: 'warning',
        title: 'Abax - окно не отвечает',
        message: 'Интерфейс Abax перестал отвечать.',
        detail: `Вы можете подождать или перезагрузить окно. Журнал: ${log.logPath}`,
        buttons: ['Подождать', 'Перезагрузить', 'Закрыть'],
        defaultId: 1,
        cancelId: 0,
      }).then((result) => {
        if (!result || win.isDestroyed()) return;
        if (result.response === 1) {
          void Promise.resolve(loadWindow(win)).catch(() => {});
        } else if (result.response === 2) {
          win.close();
        }
      });
    }, unresponsiveDelayMs);
  }

  function onResponsive() {
    clearUnresponsiveTimer();
    log.write('info', 'renderer-responsive');
  }

  function onBeforeInputEvent(win, event, input) {
    if (!input || input.type !== 'keyDown' || !win || win.isDestroyed()) return false;
    const key = typeof input.key === 'string' ? input.key.toLowerCase() : '';
    const mod = !!(input.control || input.meta);
    const openDevTools = key === 'f12' || (mod && !!input.shift && key === 'i');
    if (openDevTools) {
      event?.preventDefault?.();
      if (win.webContents.isCrashed?.()) {
        log.write('warn', 'hotkey-recover-crashed', { key });
        void Promise.resolve(loadWindow(win)).catch(() => {});
      } else {
        win.webContents.toggleDevTools?.();
      }
      return true;
    }
    if (mod && !!input.shift && key === 'r') {
      event?.preventDefault?.();
      log.write('info', 'hotkey-force-reload');
      void Promise.resolve(loadWindow(win)).catch(() => {});
      return true;
    }
    return false;
  }

  return {
    onRenderProcessGone,
    onChildProcessGone,
    onUnresponsive,
    onResponsive,
    onBeforeInputEvent,
    dispose: clearUnresponsiveTimer,
  };
}

module.exports = {
  GPU_FLAG_FILE,
  LOG_MAX_BYTES,
  RENDERER_CRASH_WINDOW_MS,
  RENDERER_CRASH_LIMIT,
  GPU_CRASH_WINDOW_MS,
  GPU_CRASH_LIMIT,
  UNRESPONSIVE_DIALOG_DELAY_MS,
  shouldDisableGpu,
  setDisableGpuFlag,
  createDiagnosticsLog,
  renameWithRetry,
  createRecoveryController,
};
