import type { CallDeviceInfo, CallDevicesState } from './types';

export interface DeviceManager {
  getState(): CallDevicesState;
  refresh(): Promise<CallDevicesState>;
  setActiveDevice(kind: MediaDeviceKind, deviceId: string): void;
  onChange(fn: (state: CallDevicesState) => void): () => void;
  onActiveDeviceLost(fn: (kind: MediaDeviceKind, lostDeviceId: string) => void): () => void;
  dispose(): void;
}

export function isAudioOutputSelectionSupported(): boolean {
  if (typeof HTMLMediaElement === 'undefined') return false;
  return 'setSinkId' in HTMLMediaElement.prototype;
}

function formatDevice(d: MediaDeviceInfo, indexByKind: number): CallDeviceInfo {
  const fallbackName =
    d.kind === 'audioinput'
      ? `Микрофон ${indexByKind}`
      : d.kind === 'videoinput'
        ? `Камера ${indexByKind}`
        : `Динамики ${indexByKind}`;
  return {
    deviceId: d.deviceId,
    groupId: d.groupId,
    kind: d.kind,
    label: d.label.trim() || fallbackName,
  };
}

export function createDeviceManager(): DeviceManager {
  let state: CallDevicesState = {
    audioInputs: [],
    videoInputs: [],
    audioOutputs: [],
    sinkIdSupported: isAudioOutputSelectionSupported(),
    activeAudioInputId: '',
    activeVideoInputId: '',
    activeAudioOutputId: '',
  };
  const changeListeners = new Set<(s: CallDevicesState) => void>();
  const lostListeners = new Set<(kind: MediaDeviceKind, lostId: string) => void>();
  let listening = false;
  let disposed = false;

  const emitChange = () => {
    const snap: CallDevicesState = {
      ...state,
      audioInputs: [...state.audioInputs],
      videoInputs: [...state.videoInputs],
      audioOutputs: [...state.audioOutputs],
    };
    for (const fn of changeListeners) fn(snap);
  };

  async function refresh(): Promise<CallDevicesState> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return state;
    }
    ensureListener();
    let raw: MediaDeviceInfo[] = [];
    try {
      raw = await navigator.mediaDevices.enumerateDevices();
    } catch {
      return state;
    }
    if (disposed) return state;

    const audioInputs: CallDeviceInfo[] = [];
    const videoInputs: CallDeviceInfo[] = [];
    const audioOutputs: CallDeviceInfo[] = [];
    for (const d of raw) {
      if (!d.deviceId) continue;
      if (d.kind === 'audioinput') audioInputs.push(formatDevice(d, audioInputs.length + 1));
      else if (d.kind === 'videoinput') videoInputs.push(formatDevice(d, videoInputs.length + 1));
      else if (d.kind === 'audiooutput') audioOutputs.push(formatDevice(d, audioOutputs.length + 1));
    }

    const lost: Array<[MediaDeviceKind, string]> = [];
    let nextAudioIn = state.activeAudioInputId;
    if (nextAudioIn && nextAudioIn !== 'default' && !audioInputs.some((d) => d.deviceId === nextAudioIn)) {
      lost.push(['audioinput', nextAudioIn]);
      nextAudioIn = '';
    }
    let nextVideoIn = state.activeVideoInputId;
    if (nextVideoIn && !videoInputs.some((d) => d.deviceId === nextVideoIn)) {
      lost.push(['videoinput', nextVideoIn]);
      nextVideoIn = '';
    }
    let nextAudioOut = state.activeAudioOutputId;
    if (nextAudioOut && nextAudioOut !== 'default' && !audioOutputs.some((d) => d.deviceId === nextAudioOut)) {
      lost.push(['audiooutput', nextAudioOut]);
      nextAudioOut = '';
    }

    state = {
      audioInputs,
      videoInputs,
      audioOutputs,
      sinkIdSupported: isAudioOutputSelectionSupported(),
      activeAudioInputId: nextAudioIn,
      activeVideoInputId: nextVideoIn,
      activeAudioOutputId: nextAudioOut,
    };
    emitChange();
    for (const [kind, id] of lost) {
      for (const fn of lostListeners) fn(kind, id);
    }
    return state;
  }

  const onDeviceChange = () => {
    void refresh();
  };

  function ensureListener(): void {
    if (listening || disposed) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) return;
    listening = true;
    navigator.mediaDevices.addEventListener('devicechange', onDeviceChange);
  }

  return {
    getState: () => ({
      ...state,
      audioInputs: [...state.audioInputs],
      videoInputs: [...state.videoInputs],
      audioOutputs: [...state.audioOutputs],
    }),
    refresh,
    setActiveDevice(kind, deviceId) {
      if (kind === 'audioinput') state = { ...state, activeAudioInputId: deviceId };
      else if (kind === 'videoinput') state = { ...state, activeVideoInputId: deviceId };
      else if (kind === 'audiooutput') state = { ...state, activeAudioOutputId: deviceId };
      emitChange();
    },
    onChange(fn) {
      changeListeners.add(fn);
      return () => changeListeners.delete(fn);
    },
    onActiveDeviceLost(fn) {
      lostListeners.add(fn);
      return () => lostListeners.delete(fn);
    },
    dispose() {
      disposed = true;
      if (listening && typeof navigator !== 'undefined' && navigator.mediaDevices?.removeEventListener) {
        navigator.mediaDevices.removeEventListener('devicechange', onDeviceChange);
      }
      changeListeners.clear();
      lostListeners.clear();
    },
  };
}
