import type { CallMediaPermissions, CallPermissionState } from './types';

export interface PermissionManager {
  getState(): CallMediaPermissions;
  refresh(): Promise<CallMediaPermissions>;
  markGranted(kind: 'microphone' | 'camera'): void;
  markDenied(kind: 'microphone' | 'camera'): void;
  onRevoked(fn: (kind: 'microphone' | 'camera') => void): () => void;
  onChange(fn: (state: CallMediaPermissions) => void): () => void;
  dispose(): void;
}

function normalizeState(state: PermissionState | undefined): CallPermissionState {
  if (state === 'granted' || state === 'denied' || state === 'prompt') return state;
  return 'unsupported';
}

export function createPermissionManager(): PermissionManager {
  let current: CallMediaPermissions = {
    microphone: 'prompt',
    camera: 'prompt',
  };
  const statuses = new Map<'microphone' | 'camera', PermissionStatus>();
  const changeListeners = new Set<(state: CallMediaPermissions) => void>();
  const revokeListeners = new Set<(kind: 'microphone' | 'camera') => void>();
  let disposed = false;

  const emitChange = () => {
    const snap = { ...current };
    for (const fn of changeListeners) fn(snap);
  };

  async function queryKind(kind: 'microphone' | 'camera'): Promise<CallPermissionState> {
    if (typeof navigator === 'undefined') return 'unsupported';
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      return 'unsupported';
    }
    const existing = statuses.get(kind);
    if (existing) return normalizeState(existing.state);
    if (!navigator.permissions || typeof navigator.permissions.query !== 'function') {
      return current[kind] === 'unsupported' ? 'prompt' : current[kind];
    }
    try {
      const status = await navigator.permissions.query({ name: kind as PermissionName });
      if (disposed) return normalizeState(status.state);
      statuses.set(kind, status);
      status.onchange = () => {
        if (disposed) return;
        const prev = current[kind];
        const next = normalizeState(status.state);
        if (prev !== next) {
          current = { ...current, [kind]: next };
          emitChange();
          if (prev === 'granted' && next === 'denied') {
            for (const fn of revokeListeners) fn(kind);
          }
        }
      };
      return normalizeState(status.state);
    } catch {
      // Firefox и Safari не поддерживают permissions.query для microphone/camera
      return current[kind] === 'unsupported' ? 'prompt' : current[kind];
    }
  }

  return {
    getState: () => ({ ...current }),

    async refresh() {
      const [microphone, camera] = await Promise.all([queryKind('microphone'), queryKind('camera')]);
      current = { microphone, camera };
      emitChange();
      return { ...current };
    },

    markGranted(kind) {
      if (current[kind] !== 'granted') {
        current = { ...current, [kind]: 'granted' };
        emitChange();
      }
    },

    markDenied(kind) {
      const prev = current[kind];
      if (prev !== 'denied') {
        current = { ...current, [kind]: 'denied' };
        emitChange();
        if (prev === 'granted') {
          for (const fn of revokeListeners) fn(kind);
        }
      }
    },

    onRevoked(fn) {
      revokeListeners.add(fn);
      return () => revokeListeners.delete(fn);
    },

    onChange(fn) {
      changeListeners.add(fn);
      return () => changeListeners.delete(fn);
    },

    dispose() {
      disposed = true;
      for (const status of statuses.values()) status.onchange = null;
      statuses.clear();
      changeListeners.clear();
      revokeListeners.clear();
    },
  };
}
