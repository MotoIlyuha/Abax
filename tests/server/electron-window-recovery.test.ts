import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
  GPU_FLAG_FILE,
  shouldDisableGpu,
  setDisableGpuFlag,
  createDiagnosticsLog,
  renameWithRetry,
  createRecoveryController,
} = require('../../electron/window-recovery.cjs');

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'abax-recovery-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function createFakeWin() {
  let destroyed = false;
  let crashed = false;
  const win = {
    isDestroyed: () => destroyed,
    close: vi.fn(() => {
      destroyed = true;
    }),
    setCrashed(value: boolean) {
      crashed = value;
    },
    webContents: {
      isCrashed: () => crashed,
      invalidate: vi.fn(),
      toggleDevTools: vi.fn(),
    },
  };
  return win;
}

describe('shouldDisableGpu и флаг GPU', () => {
  it('распознаёт переменную окружения, аргумент CLI и файл-флаг в userData', () => {
    expect(shouldDisableGpu(tmpDir, {}, [])).toEqual({ disabled: false, reason: null });
    expect(shouldDisableGpu(tmpDir, { ABAX_DISABLE_GPU: '1' }, [])).toEqual({ disabled: true, reason: 'env' });
    expect(shouldDisableGpu(tmpDir, {}, ['Abax.exe', '--disable-gpu'])).toEqual({ disabled: true, reason: 'cli' });

    expect(setDisableGpuFlag(tmpDir, true)).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, GPU_FLAG_FILE))).toBe(true);
    expect(shouldDisableGpu(tmpDir, {}, [])).toEqual({ disabled: true, reason: 'flag' });

    expect(setDisableGpuFlag(tmpDir, false)).toBe(true);
    expect(shouldDisableGpu(tmpDir, {}, [])).toEqual({ disabled: false, reason: null });
  });
});

describe('createDiagnosticsLog', () => {
  it('пишет события в userData/logs/electron.log и ротирует файл при превышении лимита', () => {
    const log = createDiagnosticsLog(tmpDir, { maxBytes: 120 });
    log.write('info', 'app-ready', { platform: 'win32' });
    log.write('error', 'render-process-gone', { reason: 'oom', exitCode: -1 });
    log.write('warn', 'renderer-auto-reload', { attempt: 1 });

    expect(fs.existsSync(log.logPath)).toBe(true);
    expect(fs.existsSync(`${log.logPath}.1`)).toBe(true);
    const combined = fs.readFileSync(`${log.logPath}.1`, 'utf8') + fs.readFileSync(log.logPath, 'utf8');
    expect(combined).toContain('render-process-gone');
    expect(combined).toContain('"reason":"oom"');
  });
});

describe('renameWithRetry', () => {
  it('повторяет переименование при временной блокировке EPERM/EBUSY на Windows', async () => {
    let calls = 0;
    const rename = vi.fn(async () => {
      calls++;
      if (calls === 1) throw Object.assign(new Error('locked'), { code: 'EPERM' });
      if (calls === 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    });
    const sleep = vi.fn(async () => {});

    await renameWithRetry('a.tmp', 'a.json', { rename, delays: [1, 2, 3], sleep });
    expect(rename).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('не повторяет невосстановимые ошибки и пробрасывает их сразу', async () => {
    const rename = vi.fn(async () => {
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    });
    const sleep = vi.fn(async () => {});

    await expect(renameWithRetry('a.tmp', 'a.json', { rename, delays: [1, 2], sleep })).rejects.toThrow('missing');
    expect(rename).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe('createRecoveryController', () => {
  it('автоматически перезагружает окно при первых падениях рендерера и открывает диалог при цикле падений', async () => {
    let clock = 1_000;
    const win = createFakeWin();
    const loadWindow = vi.fn(async () => {});
    const showMessageBox = vi.fn(async () => ({ response: 1 }));
    const app = { relaunch: vi.fn(), exit: vi.fn(), quit: vi.fn() };
    const log = createDiagnosticsLog(tmpDir);

    const recovery = createRecoveryController({
      getWindow: () => win,
      loadWindow,
      log,
      dialog: { showMessageBox },
      app,
      userDataDir: tmpDir,
      now: () => clock,
    });

    expect(recovery.onRenderProcessGone(win, { reason: 'clean-exit', exitCode: 0 })).toEqual({
      action: 'ignored',
      count: 0,
    });
    expect(loadWindow).not.toHaveBeenCalled();

    expect(recovery.onRenderProcessGone(win, { reason: 'oom', exitCode: 1 })).toEqual({
      action: 'reload',
      count: 1,
    });
    clock += 10_000;
    expect(recovery.onRenderProcessGone(win, { reason: 'crashed', exitCode: 1 })).toEqual({
      action: 'reload',
      count: 2,
    });
    expect(loadWindow).toHaveBeenCalledTimes(2);

    clock += 10_000;
    expect(recovery.onRenderProcessGone(win, { reason: 'oom', exitCode: 1 })).toEqual({
      action: 'dialog',
      count: 3,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(showMessageBox).toHaveBeenCalledTimes(1);
    expect(shouldDisableGpu(tmpDir, {}, [])).toEqual({ disabled: true, reason: 'flag' });
    expect(app.relaunch).toHaveBeenCalledTimes(1);
    expect(app.exit).toHaveBeenCalledWith(0);
  });

  it('восстанавливает окно при падениях GPU-процесса и включает безопасный режим после повторов', async () => {
    let clock = 5_000;
    const win = createFakeWin();
    const loadWindow = vi.fn(async () => {});
    const showMessageBox = vi.fn(async () => ({ response: 2 }));
    const app = { relaunch: vi.fn(), exit: vi.fn(), quit: vi.fn() };
    const log = createDiagnosticsLog(tmpDir);

    const recovery = createRecoveryController({
      getWindow: () => win,
      loadWindow,
      log,
      dialog: { showMessageBox },
      app,
      userDataDir: tmpDir,
      now: () => clock,
    });

    expect(recovery.onChildProcessGone({ type: 'Utility', reason: 'crashed' })).toEqual({
      action: 'logged',
      count: 0,
    });
    expect(recovery.onChildProcessGone({ type: 'GPU', reason: 'crashed', exitCode: -1 })).toEqual({
      action: 'invalidate',
      count: 1,
    });
    expect(win.webContents.invalidate).toHaveBeenCalledTimes(1);

    clock += 15_000;
    expect(recovery.onChildProcessGone({ type: 'GPU', reason: 'crashed', exitCode: -1 })).toEqual({
      action: 'reload',
      count: 2,
    });
    expect(loadWindow).toHaveBeenCalledTimes(1);

    clock += 15_000;
    expect(recovery.onChildProcessGone({ type: 'GPU', reason: 'crashed', exitCode: -1 })).toEqual({
      action: 'gpu-fallback',
      count: 3,
    });
    expect(shouldDisableGpu(tmpDir, {}, [])).toEqual({ disabled: true, reason: 'flag' });
    expect(showMessageBox).toHaveBeenCalledTimes(1);
  });

  it('показывает диалог при длительном зависании и отменяет его, если окно откликнулось', async () => {
    vi.useFakeTimers();
    try {
      const win = createFakeWin();
      const loadWindow = vi.fn(async () => {});
      const showMessageBox = vi.fn(async () => ({ response: 1 }));
      const log = createDiagnosticsLog(tmpDir);

      const recovery = createRecoveryController({
        getWindow: () => win,
        loadWindow,
        log,
        dialog: { showMessageBox },
        app: {},
        userDataDir: tmpDir,
        unresponsiveDelayMs: 500,
      });

      recovery.onUnresponsive(win);
      vi.advanceTimersByTime(300);
      recovery.onResponsive();
      vi.advanceTimersByTime(500);
      expect(showMessageBox).not.toHaveBeenCalled();

      recovery.onUnresponsive(win);
      await vi.advanceTimersByTimeAsync(600);
      expect(showMessageBox).toHaveBeenCalledTimes(1);
      expect(loadWindow).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('обрабатывает Ctrl+Shift+I, F12 и Ctrl+Shift+R, в том числе на упавшем рендерере', () => {
    const win = createFakeWin();
    const loadWindow = vi.fn(async () => {});
    const log = createDiagnosticsLog(tmpDir);
    const recovery = createRecoveryController({
      getWindow: () => win,
      loadWindow,
      log,
      dialog: {},
      app: {},
      userDataDir: tmpDir,
    });

    const preventDefault = vi.fn();
    expect(
      recovery.onBeforeInputEvent(win, { preventDefault }, { type: 'keyDown', control: true, shift: true, key: 'I' }),
    ).toBe(true);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(win.webContents.toggleDevTools).toHaveBeenCalledTimes(1);

    win.setCrashed(true);
    expect(recovery.onBeforeInputEvent(win, { preventDefault }, { type: 'keyDown', key: 'F12' })).toBe(true);
    expect(loadWindow).toHaveBeenCalledTimes(1);

    expect(
      recovery.onBeforeInputEvent(win, { preventDefault }, { type: 'keyDown', control: true, shift: true, key: 'R' }),
    ).toBe(true);
    expect(loadWindow).toHaveBeenCalledTimes(2);
  });
});
