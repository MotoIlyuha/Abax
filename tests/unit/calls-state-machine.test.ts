import { describe, expect, it, vi } from 'vitest';
import { createCallController, type CallsApiClient } from '../../src/calls';
import type { CallTransport, TransportEvents } from '../../src/calls/transport';
import type { DeviceManager } from '../../src/calls/device-manager';
import type { MediaManager } from '../../src/calls/media-manager';
import type { PermissionManager } from '../../src/calls/permissions';
import { describeCallError } from '../../src/calls/errors';
import { ReconnectPolicy } from '../../src/calls/reconnect';
import { ConnectionQuality } from 'livekit-client';
import { mapQuality } from '../../src/calls/livekit-transport';
import type {
  AudioProcessingSettings,
  AudioProcessorId,
  CallDevicesState,
  CallMediaPermissions,
} from '../../src/calls/types';

describe('качество соединения звонка', () => {
  it('сохраняет три уровня и отдельно помечает потерю связи', () => {
    expect(mapQuality(ConnectionQuality.Excellent)).toBe('excellent');
    expect(mapQuality(ConnectionQuality.Good)).toBe('good');
    expect(mapQuality(ConnectionQuality.Poor)).toBe('poor');
    expect(mapQuality(ConnectionQuality.Lost)).toBe('lost');
    expect(mapQuality(ConnectionQuality.Unknown)).toBe('unknown');
  });
});

function fakeMediaTrack(kind: 'audio' | 'video', id: string): MediaStreamTrack {
  let ended = false;
  return {
    id,
    kind,
    enabled: true,
    get readyState() {
      return ended ? 'ended' : 'live';
    },
    stop: vi.fn(() => {
      ended = true;
    }),
  } as unknown as MediaStreamTrack;
}

function makeHarness(overrides: { micFails?: boolean; camFails?: boolean; maxReconnectAttempts?: number } = {}) {
  let micTrack: MediaStreamTrack | null = null;
  let camTrack: MediaStreamTrack | null = null;
  let micMuted = false;
  let camMuted = false;
  let settings: AudioProcessingSettings = { noiseSuppression: true, echoCancellation: true, autoGainControl: true };
  let procId: AudioProcessorId = 'standard';

  const permsState: CallMediaPermissions = { microphone: 'prompt', camera: 'prompt' };
  const permRevokeListeners = new Set<(k: 'microphone' | 'camera') => void>();
  const permChangeListeners = new Set<(s: CallMediaPermissions) => void>();

  const permissions: PermissionManager = {
    getState: () => ({ ...permsState }),
    refresh: vi.fn(async () => ({ ...permsState })),
    markGranted: (k) => {
      permsState[k] = 'granted';
    },
    markDenied: (k) => {
      permsState[k] = 'denied';
    },
    onRevoked: (fn) => {
      permRevokeListeners.add(fn);
      return () => permRevokeListeners.delete(fn);
    },
    onChange: (fn) => {
      permChangeListeners.add(fn);
      return () => permChangeListeners.delete(fn);
    },
    dispose: vi.fn(),
  };

  const devicesState: CallDevicesState = {
    audioInputs: [{ deviceId: 'mic-1', groupId: 'g1', kind: 'audioinput', label: 'Микрофон 1' }],
    videoInputs: [{ deviceId: 'cam-1', groupId: 'g2', kind: 'videoinput', label: 'Камера 1' }],
    audioOutputs: [{ deviceId: 'spk-1', groupId: 'g3', kind: 'audiooutput', label: 'Динамики 1' }],
    sinkIdSupported: true,
    activeAudioInputId: '',
    activeVideoInputId: '',
    activeAudioOutputId: '',
  };
  const lostDeviceListeners = new Set<(kind: MediaDeviceKind, id: string) => void>();
  const devices: DeviceManager = {
    getState: () => ({ ...devicesState }),
    refresh: vi.fn(async () => ({ ...devicesState })),
    setActiveDevice: (k, id) => {
      if (k === 'audioinput') devicesState.activeAudioInputId = id;
      if (k === 'videoinput') devicesState.activeVideoInputId = id;
      if (k === 'audiooutput') devicesState.activeAudioOutputId = id;
    },
    onChange: () => () => {},
    onActiveDeviceLost: (fn) => {
      lostDeviceListeners.add(fn);
      return () => lostDeviceListeners.delete(fn);
    },
    dispose: vi.fn(),
  };

  const media: MediaManager = {
    getAudioSettings: () => ({ ...settings }),
    getAudioProcessorId: () => procId,
    getProcessorFallbackReason: () => null,
    getMicTrack: () => micTrack,
    getRawMicTrack: () => micTrack,
    getCameraTrack: () => camTrack,
    isMicMuted: () => micMuted,
    isCameraMuted: () => camMuted,
    acquireMicrophone: vi.fn(async (devId?: string) => {
      if (overrides.micFails) throw describeCallError('permission-denied');
      micTrack = fakeMediaTrack('audio', devId || 'mic-default');
      micMuted = false;
      return micTrack;
    }),
    acquireCamera: vi.fn(async (devId?: string) => {
      if (overrides.camFails) throw describeCallError('permission-denied');
      camTrack = fakeMediaTrack('video', devId || 'cam-default');
      camMuted = false;
      return camTrack;
    }),
    setMicMuted: (m) => {
      micMuted = m;
      if (micTrack) micTrack.enabled = !m;
    },
    setCameraMuted: (m) => {
      camMuted = m;
      if (camTrack) camTrack.enabled = !m;
    },
    setAudioSettings: vi.fn(async (patch) => {
      settings = { ...settings, ...patch };
      return micTrack;
    }),
    setAudioProcessor: vi.fn(async (id) => {
      procId = id;
      if (micTrack) micTrack = fakeMediaTrack('audio', `proc-${id}`);
      return { track: micTrack, activeId: id, fallbackReason: null };
    }),
    registerAudioProcessor: vi.fn(),
    stopMicrophone: vi.fn(() => {
      micTrack?.stop();
      micTrack = null;
      micMuted = false;
    }),
    stopCamera: vi.fn(() => {
      camTrack?.stop();
      camTrack = null;
      camMuted = false;
    }),
    disposeAll: vi.fn(() => {
      micTrack?.stop();
      camTrack?.stop();
      micTrack = null;
      camTrack = null;
      micMuted = false;
      camMuted = false;
    }),
  };

  let transportEvents: TransportEvents = {};
  let connectCount = 0;
  let tokenCounter = 0;
  const transport: CallTransport = {
    setEvents: (ev) => {
      transportEvents = ev;
    },
    connect: vi.fn(async () => {
      connectCount++;
    }),
    disconnect: vi.fn(async () => {}),
    publishAudio: vi.fn(async () => {}),
    unpublishAudio: vi.fn(async () => {}),
    replaceAudioTrack: vi.fn(async () => {}),
    setAudioMuted: vi.fn(async () => {}),
    publishVideo: vi.fn(async () => {}),
    unpublishVideo: vi.fn(async () => {}),
    replaceVideoTrack: vi.fn(async () => {}),
    setVideoMuted: vi.fn(async () => {}),
    setVideoQualityPreset: vi.fn(async () => {}),
    switchAudioOutput: vi.fn(async () => true),
    startAudioPlayback: vi.fn(async () => {}),
    getParticipants: () => [],
    getStatsReports: vi.fn(async () => []),
    dispose: vi.fn(async () => {}),
  };

  const api: CallsApiClient = {
    getConfig: vi.fn(async () => ({
      enabled: true,
      devMode: true,
      mediaConfigured: true,
      canCreate: true,
      maxParticipants: 6,
      tokenTtlSec: 600,
      maxActivePerHost: 3,
    })),
    listCalls: vi.fn(async () => []),
    createCall: vi.fn(async () => {
      throw new Error('not used');
    }),
    getCall: vi.fn(async (callId) => ({
      call: {
        id: callId,
        roomName: `abax-call-${callId}`,
        kind: 'lab' as const,
        projectId: null,
        title: 'Тест',
        status: 'active' as const,
        maxParticipants: 6,
        isHost: true,
        admissionMode: 'auto' as const,
        entryLocked: false,
        createdAt: 1,
        endedAt: null,
      },
    })),
    issueToken: vi.fn(async (callId) => ({
      callId,
      roomName: `abax-call-${callId}`,
      url: 'ws://127.0.0.1:7880',
      token: `tok-${++tokenCounter}`,
      identity: 'u:host-1',
      displayName: 'Ведущий',
      role: 'host' as const,
      expiresAt: Date.now() + 600_000,
      refreshAfterMs: 450_000,
      maxParticipants: 6,
      guestResumeToken: 'g:1234567890abcdef.mac',
    })),
    endCall: vi.fn(async (callId) => ({
      ok: true,
      call: {
        id: callId,
        roomName: `abax-call-${callId}`,
        kind: 'lab' as const,
        projectId: null,
        title: 'Тест',
        status: 'ended' as const,
        maxParticipants: 6,
        isHost: true,
        admissionMode: 'auto' as const,
        entryLocked: false,
        createdAt: 1,
        endedAt: 2,
      },
    })),
  };

  const reconnectPolicy = new ReconnectPolicy({
    maxAttempts: overrides.maxReconnectAttempts ?? 2,
    baseDelayMs: 5,
    maxDelayMs: 10,
    totalBudgetMs: 1000,
    random: () => 0,
  });

  const controller = createCallController({
    api,
    transport,
    media,
    permissions,
    devices,
    reconnectPolicy,
    statsIntervalMs: 60_000,
  });

  return {
    controller,
    api,
    transport,
    media,
    permissions,
    devices,
    emitTransportDisconnected: (ev: Parameters<NonNullable<TransportEvents['onDisconnected']>>[0]) =>
      transportEvents.onDisconnected?.(ev),
    revokePermission: (k: 'microphone' | 'camera') => {
      for (const fn of permRevokeListeners) fn(k);
    },
    loseDevice: (kind: MediaDeviceKind, id: string) => {
      for (const fn of lostDeviceListeners) fn(kind, id);
    },
    getConnectCount: () => connectCount,
  };
}

describe('CallController lifecycle и инварианты медиапотоков', () => {
  it('не захватывает микрофон и камеру при инициализации и поддерживает динамическое включение видео без переподключения', async () => {
    const h = makeHarness();
    expect(h.controller.getSnapshot().state).toBe('idle');
    await h.controller.refreshEnvironment();
    expect(h.media.acquireMicrophone).not.toHaveBeenCalled();
    expect(h.media.acquireCamera).not.toHaveBeenCalled();

    await h.controller.join({ callId: 'call-12345678', withMicrophone: true });
    expect(h.controller.getSnapshot().state).toBe('connected');
    expect(h.controller.getSnapshot().micEnabled).toBe(true);
    expect(h.controller.getSnapshot().cameraEnabled).toBe(false);
    expect(h.getConnectCount()).toBe(1);

    await h.controller.setCameraEnabled(true);
    expect(h.controller.getSnapshot().cameraEnabled).toBe(true);
    expect(h.transport.publishVideo).toHaveBeenCalledTimes(1);
    expect(h.getConnectCount()).toBe(1);

    await h.controller.selectAudioInput('mic-1');
    await h.controller.selectVideoInput('cam-1');
    await h.controller.selectAudioOutput('spk-1');
    await h.controller.setAudioProcessor('voice-highpass');
    expect(h.transport.replaceAudioTrack).toHaveBeenCalled();
    expect(h.transport.replaceVideoTrack).toHaveBeenCalled();
    expect(h.transport.switchAudioOutput).toHaveBeenCalledWith('spk-1');
    expect(h.getConnectCount()).toBe(1);

    await h.controller.setCameraEnabled(false);
    expect(h.controller.getSnapshot().cameraEnabled).toBe(false);
    expect(h.media.stopCamera).toHaveBeenCalled();
    expect(h.transport.unpublishVideo).toHaveBeenCalled();

    await h.controller.leave();
    expect(h.controller.getSnapshot().state).toBe('disconnected');
    expect(h.media.disposeAll).toHaveBeenCalled();
    await h.controller.dispose();
  });

  it('отмена закрытия вкладки сохраняет звонок, ручной выход отменяет восстановление', async () => {
    const h = makeHarness();
    await h.controller.join({ callId: 'call-12345678', withMicrophone: true });
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(h.controller.getSnapshot().state).toBe('connected');
    h.emitTransportDisconnected({ reason: 'network', message: 'Сеть' });
    await h.controller.leave();
    window.dispatchEvent(new Event('online'));
    expect(h.controller.getSnapshot().state).toBe('disconnected');
    expect(h.getConnectCount()).toBe(1);
    await h.controller.dispose();
  });

  it('отказ камеры не мешает голосовому звонку', async () => {
    const h = makeHarness({ camFails: true });
    await h.controller.join({ callId: 'call-12345678', withMicrophone: true, withCamera: true });
    const snap = h.controller.getSnapshot();
    expect(snap.state).toBe('connected');
    expect(snap.micEnabled).toBe(true);
    expect(snap.cameraEnabled).toBe(false);
    expect(snap.lastError?.code).toBe('permission-denied');
    await h.controller.dispose();
  });

  it('обрабатывает отзыв разрешений и отключение устройства без падения звонка', async () => {
    const h = makeHarness();
    await h.controller.join({ callId: 'call-12345678', withMicrophone: true });
    await h.controller.setCameraEnabled(true);

    h.revokePermission('camera');
    expect(h.controller.getSnapshot().cameraEnabled).toBe(false);
    expect(h.controller.getSnapshot().lastError?.code).toBe('permission-revoked');
    expect(h.controller.getSnapshot().state).toBe('connected');

    h.loseDevice('audioinput', 'mic-default');
    expect(h.controller.getSnapshot().micEnabled).toBe(false);
    expect(h.controller.getSnapshot().lastError?.code).toBe('device-disconnected');
    expect(h.controller.getSnapshot().state).toBe('connected');
    await h.controller.dispose();
  });

  it('ограничивает попытки переподключения и освобождает ресурсы при исчерпании лимита', async () => {
    const h = makeHarness({ maxReconnectAttempts: 2 });
    await h.controller.join({ callId: 'call-12345678', withMicrophone: true });

    (h.transport.connect as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('network error'));
    h.emitTransportDisconnected({ reason: 'network', message: 'Потеряна связь' });

    await vi.waitFor(
      () => {
        expect(h.controller.getSnapshot().state).toBe('failed');
      },
      { timeout: 1000 },
    );

    expect(h.controller.getSnapshot().lastError?.code).toBe('reconnect-exhausted');
    expect(h.media.disposeAll).toHaveBeenCalled();
    expect(h.getConnectCount()).toBe(1);
    await h.controller.dispose();
  });

  it('завершение комнаты хостом немедленно переводит в disconnected без реконнекта', async () => {
    const h = makeHarness();
    await h.controller.join({ callId: 'call-12345678', withMicrophone: true });

    h.emitTransportDisconnected({ reason: 'host-ended', message: 'Организатор завершил звонок.' });
    expect(h.controller.getSnapshot().state).toBe('disconnected');
    expect(h.controller.getSnapshot().lastError?.code).toBe('host-ended');
    expect(h.media.disposeAll).toHaveBeenCalled();
    await h.controller.dispose();
  });

  it('переводит участника в состояние ожидания при ручном допуске и подключает только после одобрения', async () => {
    const h = makeHarness();
    let admissionStatus: 'pending' | 'approved' = 'pending';

    h.api.getCall = vi.fn(async (callId) => ({
      call: {
        id: callId,
        roomName: `abax-call-${callId}`,
        kind: 'lab' as const,
        projectId: null,
        title: 'Тест',
        status: 'active' as const,
        maxParticipants: 6,
        isHost: false,
        admissionMode: 'manual' as const,
        entryLocked: false,
        createdAt: 1,
        endedAt: null,
      },
    }));
    h.api.requestAdmission = vi.fn(async (callId) => ({
      status: 'pending' as const,
      callId,
      identity: 'g:1234567890abcdef',
      displayName: 'Гость',
      role: 'guest' as const,
      guestResumeToken: 'g:1234567890abcdef.mac',
    }));
    h.api.getCallState = vi.fn(async (callId) => ({
      call: {
        id: callId,
        roomName: `abax-call-${callId}`,
        kind: 'lab' as const,
        projectId: null,
        title: 'Тест',
        status: 'active' as const,
        maxParticipants: 6,
        isHost: false,
        admissionMode: 'manual' as const,
        entryLocked: false,
        createdAt: 1,
        endedAt: null,
      },
      admissionStatus,
      raisedHands: [],
    }));
    h.api.issueToken = vi.fn(async (callId) => ({
      callId,
      roomName: `abax-call-${callId}`,
      url: 'ws://127.0.0.1:7880',
      token: 'tok-approved',
      identity: 'g:1234567890abcdef',
      displayName: 'Гость',
      role: 'guest' as const,
      expiresAt: Date.now() + 600_000,
      refreshAfterMs: 450_000,
      maxParticipants: 6,
      guestResumeToken: 'g:1234567890abcdef.mac',
    }));

    await h.controller.join({ callId: 'call-manual-1', withMicrophone: true, displayName: 'Гость' });
    expect(h.controller.getSnapshot().state).toBe('waiting');
    expect(h.controller.getSnapshot().admissionStatus).toBe('pending');
    expect(h.getConnectCount()).toBe(0);
    expect(h.media.acquireMicrophone).not.toHaveBeenCalled();

    // После одобрения ведущим и обновления состояния участник подключается к медиакомнате
    admissionStatus = 'approved';
    await h.controller.refreshRoomState();
    expect(h.controller.getSnapshot().state).toBe('connected');
    expect(h.getConnectCount()).toBe(1);
    expect(h.media.acquireMicrophone).toHaveBeenCalledTimes(1);
    await h.controller.dispose();
  });

  it('отклоняет вход при отказе ведущего и блокирует подключение при закрытом входе', async () => {
    const h = makeHarness();
    h.api.getCall = vi.fn(async (callId) => ({
      call: {
        id: callId,
        roomName: `abax-call-${callId}`,
        kind: 'lab' as const,
        projectId: null,
        title: 'Тест',
        status: 'active' as const,
        maxParticipants: 6,
        isHost: false,
        admissionMode: 'manual' as const,
        entryLocked: false,
        createdAt: 1,
        endedAt: null,
      },
    }));
    h.api.requestAdmission = vi.fn(async (callId) => ({
      status: 'pending' as const,
      callId,
      identity: 'g:abcdef1234567890',
      displayName: 'Гость',
      role: 'guest' as const,
      guestResumeToken: 'g:abcdef1234567890.mac',
    }));
    h.api.getCallState = vi.fn(async (callId) => ({
      call: {
        id: callId,
        roomName: `abax-call-${callId}`,
        kind: 'lab' as const,
        projectId: null,
        title: 'Тест',
        status: 'active' as const,
        maxParticipants: 6,
        isHost: false,
        admissionMode: 'manual' as const,
        entryLocked: false,
        createdAt: 1,
        endedAt: null,
      },
      admissionStatus: 'rejected' as const,
      raisedHands: [],
    }));

    await h.controller.join({ callId: 'call-reject-1', withMicrophone: true });
    expect(h.controller.getSnapshot().state).toBe('waiting');
    await h.controller.refreshRoomState();
    expect(h.controller.getSnapshot().state).toBe('failed');
    expect(h.controller.getSnapshot().lastError?.code).toBe('call-admission-rejected');
    expect(h.getConnectCount()).toBe(0);

    // Закрытый вход сразу отклоняет нового участника до захвата устройств
    h.api.getCall = vi.fn(async (callId) => ({
      call: {
        id: callId,
        roomName: `abax-call-${callId}`,
        kind: 'lab' as const,
        projectId: null,
        title: 'Тест',
        status: 'active' as const,
        maxParticipants: 6,
        isHost: false,
        admissionMode: 'auto' as const,
        entryLocked: true,
        createdAt: 1,
        endedAt: null,
      },
    }));
    await h.controller.join({ callId: 'call-locked-1', withMicrophone: true });
    expect(h.controller.getSnapshot().state).toBe('failed');
    expect(h.controller.getSnapshot().lastError?.code).toBe('call-entry-locked');
    expect(h.media.acquireMicrophone).not.toHaveBeenCalled();
    await h.controller.dispose();
  });

  it('обновляет поднятую руку и сбрасывает состояние при выходе из звонка', async () => {
    const h = makeHarness();
    let raisedHands: Array<{ identity: string; displayName: string; raisedAt: number }> = [];
    const leaveSpy = vi.fn(async () => ({ ok: true }));

    h.api.leaveCall = leaveSpy;
    h.api.setHandRaised = vi.fn(async (callId, opts) => {
      raisedHands = opts.raised ? [{ identity: 'u:host-1', displayName: 'Ведущий', raisedAt: 1234 }] : [];
      return {
        call: {
          id: callId,
          roomName: `abax-call-${callId}`,
          kind: 'lab' as const,
          projectId: null,
          title: 'Тест',
          status: 'active' as const,
          maxParticipants: 6,
          isHost: true,
          admissionMode: 'auto' as const,
          entryLocked: false,
          createdAt: 1,
          endedAt: null,
        },
        admissionStatus: 'approved' as const,
        raisedHands,
        waitingRequests: [],
      };
    });

    await h.controller.join({ callId: 'call-hand-1', withMicrophone: true });
    expect(h.controller.getSnapshot().handRaised).toBe(false);

    expect(await h.controller.toggleHandRaised()).toBe(true);
    expect(h.controller.getSnapshot().handRaised).toBe(true);
    expect(h.controller.getSnapshot().participants[0]?.raisedHandAt).toBe(1234);

    await h.controller.leave();
    expect(leaveSpy).toHaveBeenCalledTimes(1);
    expect(h.controller.getSnapshot().handRaised).toBe(false);
    expect(h.controller.getSnapshot().raisedHands).toEqual([]);
    await h.controller.dispose();
  });
});
