// Комната совместной работы: настоящий локальный хаб electron/share.cjs плюс гость,
// который шлёт реальные сообщения { t: 'cursor', x, y, pageId } по WebSocket.
import { createRequire } from 'node:module';
import path from 'node:path';
import { REPO_ROOT } from './env.mjs';
import { easeInOutCubic, sleep } from './session.mjs';

const require = createRequire(import.meta.url);
const { createShareServer, PROTO } = require(path.join(REPO_ROOT, 'electron/share.cjs'));
const WS = require(path.join(REPO_ROOT, 'node_modules/ws'));

/**
 * Заглушка окна Electron: хранилище проектов живёт в Node (как doskaAPI в preload),
 * а обработчики share:* отвечают за настоящий локальный хаб electron/share.cjs.
 */
export async function exposeDesktopApi(page, server, { projects = [], maxEditors = 4 } = {}) {
  const store = new Map(projects.map((project) => [project.id, project]));
  const metas = () =>
    [...store.values()]
      .map((p) => ({
        id: p.id,
        name: p.name,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        pageCount: Array.isArray(p.pages) ? p.pages.length : 1,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  let started = false;
  const info = () => ({
    port: server.port,
    code: server.code,
    url: `http://127.0.0.1:${server.port}/?room=${server.code}`,
    maxEditors,
    cloud: null,
  });
  await page.exposeFunction('__promoStorage', async (op, arg) => {
    if (op === 'list') return metas();
    if (op === 'load') return store.get(arg) ?? null;
    if (op === 'save') {
      store.set(arg.id, arg);
      return undefined;
    }
    if (op === 'remove') {
      store.delete(arg);
      return undefined;
    }
    throw new Error(op);
  });
  await page.exposeFunction('__promoShare', async (op, arg) => {
    if (op === 'start') {
      started = true;
      return { ok: true, ...info(), hostKey: server.hostKey, users: server.users() };
    }
    if (op === 'status') return started ? { active: true, ...info(), users: server.users() } : { active: false };
    if (op === 'stop') {
      started = false;
      return { ok: true };
    }
    if (op === 'setRights') return server.setRights(arg.uid, arg.patch);
    if (op === 'cloudStart') return { ok: false, error: 'без облака' };
    if (op === 'cloudStop') return { ok: true };
    if (op === 'testWindow') return { ok: false };
    return { ok: false, error: op };
  });
  await page.addInitScript(() => {
    const w = window;
    const st = (op, arg) => w.__promoStorage(op, arg);
    const sh = (op, arg) => w.__promoShare(op, arg);
    w.doskaAPI = {
      list: () => st('list'),
      load: (id) => st('load', id),
      save: (project) => st('save', project),
      remove: (id) => st('remove', id),
      exportPng: async () => true,
      pickPdf: async () => null,
      pickImage: async () => null,
      shareStart: () => sh('start'),
      shareStop: () => sh('stop'),
      shareStatus: () => sh('status'),
      shareSetRights: (uid, patch) => sh('setRights', { uid, patch }),
      shareOpenTestWindow: () => sh('testWindow'),
      shareCloudStart: () => sh('cloudStart'),
      shareCloudStop: () => sh('cloudStop'),
      appInfo: async () => ({ platform: 'win32', portable: false }),
      setAppIcon: async () => true,
    };
  });
}

export async function startRoom({ project, distDir = path.join(REPO_ROOT, 'dist') } = {}) {
  const code = 'PROMO' + Math.random().toString(36).slice(2, 5).toUpperCase();
  const server = await createShareServer({ port: 0, code });
  server.setDistDir(distDir);
  return { server, project, url: `http://127.0.0.1:${server.port}/?room=${code}` };
}

/**
 * Гость-ученик: реальное WebSocket-подключение к хабу. Курсор ведёт себя как у живого человека:
 * траектория по кубическому easing, сообщение каждые ~30 мс.
 */
export class GuestCursor {
  constructor({ server, name, cursorId = 'coral', pageId }) {
    this.server = server;
    this.name = name;
    this.cursorId = cursorId;
    this.pageId = pageId;
    this.position = null;
    this.timer = null;
    this.socket = null;
    this.inbox = [];
  }

  get url() {
    const params = new URLSearchParams({
      code: this.server.code,
      name: this.name,
      cursor: this.cursorId,
      proto: String(PROTO),
    });
    return `ws://127.0.0.1:${this.server.port}/ws?${params.toString()}`;
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const socket = new WS(this.url);
      this.socket = socket;
      socket.on('message', (raw) => {
        try {
          this.inbox.push(JSON.parse(raw.toString()));
        } catch {
          /* некорректное сообщение хаба не наше дело */
        }
      });
      socket.on('open', () => resolve());
      socket.on('error', reject);
    });
    for (let i = 0; i < 60; i += 1) {
      const init = this.inbox.find((m) => m.t === 'init');
      if (init) {
        if (!this.pageId) this.pageId = init.project?.pages?.[0]?.id;
        return init;
      }
      await sleep(50);
    }
    return null;
  }

  send(x, y) {
    this.position = { x, y };
    if (this.socket?.readyState === 1) {
      this.socket.send(JSON.stringify({ t: 'cursor', x, y, pageId: this.pageId }));
    }
  }

  /** Плавный проход по сцене: шаг ~30 мс по абсолютным срокам, easing тот же, что у курсора. */
  async moveTo(to, { duration = 900, from = null, easing = easeInOutCubic } = {}) {
    const start = from ?? this.position ?? to;
    const steps = Math.max(4, Math.round(duration / 30));
    const began = Date.now();
    for (let i = 1; i <= steps; i += 1) {
      const k = easing(i / steps);
      this.send(start.x + (to.x - start.x) * k, start.y + (to.y - start.y) * k);
      if (i < steps) {
        const wait = began + (duration * i) / steps - Date.now();
        if (wait > 0) await sleep(wait);
      }
    }
    return to;
  }

  /** Микродвижение на месте: курсор живой, но стоит (мелкая дрожь 1-2 px). */
  async hold(ms, { amplitude = 1.6 } = {}) {
    const base = this.position ?? { x: 0, y: 0 };
    const steps = Math.max(1, Math.round(ms / 100));
    const began = Date.now();
    for (let i = 0; i < steps; i += 1) {
      const a = (i / 4) * Math.PI;
      this.send(base.x + Math.sin(a) * amplitude, base.y + Math.cos(a * 0.7) * amplitude * 0.6);
      const wait = began + ((i + 1) * ms) / steps - Date.now();
      if (wait > 0) await sleep(wait);
    }
    this.send(base.x, base.y);
  }

  close() {
    if (this.timer) clearInterval(this.timer);
    this.socket?.close();
  }
}
