import { createCallsApiClient, type CallsApiClient } from './auth-client';
import type { AudioTrackProcessor } from './audio-pipeline';
import { createDeviceManager, type DeviceManager } from './device-manager';
import {
  emptyDiagnosticsSnapshot,
  exportAnonymizedReport,
  parseRtcStatsReports,
  trackStateFromMedia,
  type AnonymizedCallReport,
  type RtcStatsSample,
} from './diagnostics';
import { CallError, describeCallError, normalizeCallError } from './errors';
import { createLiveKitTransport } from './livekit-transport';
import { createMediaManager, defaultAudioSettings, type MediaManager } from './media-manager';
import { createPermissionManager, type PermissionManager } from './permissions';
import { isFatalCallErrorCode, ReconnectPolicy } from './reconnect';
import type { CallTransport } from './transport';
import type {
  AudioProcessingSettings,
  AudioProcessorId,
  CallDiagnosticsSnapshot,
  CallErrorCode,
  CallErrorInfo,
  CallLifecycleState,
  CallParticipantRole,
  CallParticipantView,
  CallRoomInfo,
  CallSnapshot,
  VideoQualityPreset,
} from './types';

export interface JoinCallOptions {
  callId: string;
  joinToken?: string;
  invite?: string;
  displayName?: string;
  withMicrophone: boolean;
  withCamera?: boolean;
}

export interface CallControllerDeps {
  api?: CallsApiClient;
  transport?: CallTransport;
  media?: MediaManager;
  permissions?: PermissionManager;
  devices?: DeviceManager;
  reconnectPolicy?: ReconnectPolicy;
  statsIntervalMs?: number;
  now?: () => number;
}

export interface CallController {
  getSnapshot(): CallSnapshot;
  subscribe(listener: (snapshot: CallSnapshot) => void): () => void;
  refreshEnvironment(): Promise<void>;
  join(options: JoinCallOptions): Promise<void>;
  leave(reason?: string): Promise<void>;
  endCall(): Promise<void>;
  setMicrophoneEnabled(enabled: boolean): Promise<boolean>;
  toggleMicrophone(): Promise<boolean>;
  setCameraEnabled(enabled: boolean): Promise<boolean>;
  toggleCamera(): Promise<boolean>;
  selectAudioInput(deviceId: string): Promise<void>;
  selectVideoInput(deviceId: string): Promise<void>;
  selectAudioOutput(deviceId: string): Promise<boolean>;
  updateAudioSettings(patch: Partial<AudioProcessingSettings>): Promise<void>;
  setAudioProcessor(id: AudioProcessorId): Promise<void>;
  registerAudioProcessor(processor: AudioTrackProcessor): void;
  setVideoQualityPreset(preset: VideoQualityPreset): Promise<void>;
  unlockAudioPlayback(): Promise<void>;
  collectDiagnosticsNow(): Promise<CallDiagnosticsSnapshot>;
  exportReport(): AnonymizedCallReport;
  dispose(): Promise<void>;
}

const MAX_DIAG_ERRORS = 20;

export function createCallController(deps: CallControllerDeps = {}): CallController {
  const now = deps.now ?? (() => Date.now());
  const api = deps.api ?? createCallsApiClient();
  const transport = deps.transport ?? createLiveKitTransport();
  const permissions = deps.permissions ?? createPermissionManager();
  const devices = deps.devices ?? createDeviceManager();
  const reconnectPolicy = deps.reconnectPolicy ?? new ReconnectPolicy({ now });
  const statsIntervalMs = deps.statsIntervalMs ?? 2000;

  let disposed = false;
  let sessionEpoch = 0;
  let state: CallLifecycleState = 'idle';
  let callInfo: CallRoomInfo | null = null;
  let localIdentity: string | null = null;
  let role: CallParticipantRole | null = null;
  let localAudioLevel = 0;
  let audioPlaybackBlocked = false;
  let videoQualityPreset: VideoQualityPreset = 'auto';
  let participants: CallParticipantView[] = [];
  let diagnostics: CallDiagnosticsSnapshot = emptyDiagnosticsSnapshot(now());
  let lastError: CallErrorInfo | null = null;
  let disconnectReason: string | null = null;
  let tokenExpiresAt: number | null = null;
  let errorLog: Array<{ timestamp: number; code: CallErrorCode; message: string }> = [];
  let statsSample: RtcStatsSample | null = null;

  let lastJoinOpts: JoinCallOptions | null = null;
  let guestResumeToken: string | undefined;
  let tokenRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let statsTimer: ReturnType<typeof setInterval> | null = null;
  let wantMic = false;
  let wantCam = false;

  const listeners = new Set<(snapshot: CallSnapshot) => void>();

  const media =
    deps.media ??
    createMediaManager({
      onAudioLevel(level) {
        if (localAudioLevel !== level) {
          localAudioLevel = level;
          emit();
        }
      },
      onTrackEnded(kind) {
        void handleHardwareTrackEnded(kind);
      },
      onProcessorFallback(track, reason) {
        recordError(
          new CallError('unknown', `Аудиопроцессор отключён (${reason}), используется стандартная обработка`, true),
        );
        void transport.replaceAudioTrack(track).catch(() => {});
        emit();
      },
    });

  function clearTimers(): void {
    if (tokenRefreshTimer) {
      clearTimeout(tokenRefreshTimer);
      tokenRefreshTimer = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (statsTimer) {
      clearInterval(statsTimer);
      statsTimer = null;
    }
  }

  function recordError(err: CallError): void {
    const t = now();
    lastError = {
      code: err.code,
      message: err.message,
      recoverable: err.recoverable,
      timestamp: t,
    };
    errorLog = [...errorLog, { timestamp: t, code: err.code, message: err.message }].slice(-MAX_DIAG_ERRORS);
    diagnostics = { ...diagnostics, errors: errorLog };
  }

  function computeMicEnabled(): boolean {
    const raw = media.getRawMicTrack();
    return Boolean(raw && raw.readyState === 'live' && !media.isMicMuted());
  }

  function computeCameraEnabled(): boolean {
    const cam = media.getCameraTrack();
    return Boolean(cam && cam.readyState === 'live' && !media.isCameraMuted());
  }

  function syncLocalParticipantPreview(): void {
    const micEnabled = computeMicEnabled();
    const cameraEnabled = computeCameraEnabled();
    const localVideo = cameraEnabled ? media.getCameraTrack() : null;
    const baseParticipants = state === 'connected' || state === 'reconnecting' ? transport.getParticipants() : [];
    const hasLocal = baseParticipants.some((p) => p.isLocal);
    if (!hasLocal && localIdentity) {
      baseParticipants.unshift({
        sid: localIdentity,
        identity: localIdentity,
        name: lastJoinOpts?.displayName || 'Вы',
        isLocal: true,
        isHost: role === 'host',
        isSpeaking: localAudioLevel > 0.08 && micEnabled,
        audioLevel: micEnabled ? localAudioLevel : 0,
        micEnabled,
        cameraEnabled,
        connectionQuality: 'unknown',
        videoTrack: localVideo,
        audioTrack: null,
      });
    }
    participants = baseParticipants.map((p) =>
      p.isLocal
        ? {
            ...p,
            micEnabled,
            cameraEnabled,
            audioLevel: micEnabled ? localAudioLevel : 0,
            isSpeaking: p.isSpeaking || (micEnabled && localAudioLevel > 0.08),
            videoTrack: localVideo ?? p.videoTrack,
          }
        : p,
    );
  }

  function getSnapshot(): CallSnapshot {
    const micEnabled = computeMicEnabled();
    const cameraEnabled = computeCameraEnabled();
    return {
      state,
      call: callInfo ? { ...callInfo } : null,
      localIdentity,
      role,
      micEnabled,
      cameraEnabled,
      localAudioLevel: micEnabled ? localAudioLevel : 0,
      audioPlaybackBlocked,
      permissions: permissions.getState(),
      devices: devices.getState(),
      audioSettings: media.getAudioSettings(),
      audioProcessorId: media.getAudioProcessorId(),
      audioProcessorFallbackReason: media.getProcessorFallbackReason(),
      videoQualityPreset,
      participants: participants.map((p) => ({ ...p })),
      diagnostics: {
        ...diagnostics,
        reconnectEvents: reconnectPolicy.getEvents(),
        errors: [...errorLog],
      },
      lastError: lastError ? { ...lastError } : null,
      reconnectCount: reconnectPolicy.getEvents().filter((e) => e.outcome === 'reconnected').length,
      disconnectReason,
      tokenExpiresAt,
    };
  }

  function emit(): void {
    if (disposed) return;
    syncLocalParticipantPreview();
    const snap = getSnapshot();
    for (const fn of listeners) fn(snap);
  }

  async function collectDiagnosticsNow(): Promise<CallDiagnosticsSnapshot> {
    if (disposed || (state !== 'connected' && state !== 'reconnecting')) {
      return { ...diagnostics, reconnectEvents: reconnectPolicy.getEvents(), errors: [...errorLog] };
    }
    const reports = await transport.getStatsReports().catch(() => []);
    const micTrack = media.getMicTrack();
    const camTrack = media.getCameraTrack();
    const localTracks = [
      {
        direction: 'outbound' as const,
        kind: 'audio' as const,
        state: trackStateFromMedia(micTrack, media.isMicMuted()),
        codec: diagnostics.audioCodec,
        bitrateKbps: diagnostics.audioOutKbps,
        packetLossPct: null,
        jitterMs: null,
        width: null,
        height: null,
        fps: null,
      },
      {
        direction: 'outbound' as const,
        kind: 'video' as const,
        state: trackStateFromMedia(camTrack, media.isCameraMuted()),
        codec: diagnostics.videoCodec,
        bitrateKbps: diagnostics.videoOutKbps,
        packetLossPct: null,
        jitterMs: null,
        width: diagnostics.outboundVideoWidth,
        height: diagnostics.outboundVideoHeight,
        fps: diagnostics.outboundVideoFps,
      },
    ];
    const remoteTracks = participants
      .filter((p) => !p.isLocal)
      .flatMap((p) => [
        {
          direction: 'inbound' as const,
          kind: 'audio' as const,
          state: trackStateFromMedia(p.audioTrack, !p.micEnabled),
          codec: diagnostics.audioCodec,
          bitrateKbps: diagnostics.audioInKbps,
          packetLossPct: diagnostics.packetLossPct,
          jitterMs: diagnostics.jitterMs,
          width: null,
          height: null,
          fps: null,
        },
        {
          direction: 'inbound' as const,
          kind: 'video' as const,
          state: trackStateFromMedia(p.videoTrack, !p.cameraEnabled),
          codec: diagnostics.videoCodec,
          bitrateKbps: diagnostics.videoInKbps,
          packetLossPct: diagnostics.packetLossPct,
          jitterMs: diagnostics.jitterMs,
          width: diagnostics.inboundVideoWidth,
          height: diagnostics.inboundVideoHeight,
          fps: diagnostics.inboundVideoFps,
        },
      ]);

    const parsed = parseRtcStatsReports(reports, statsSample, now(), {
      localTracks,
      remoteTracks,
      reconnectEvents: reconnectPolicy.getEvents(),
      errors: errorLog,
    });
    statsSample = parsed.sample;
    diagnostics = parsed.snapshot;
    emit();
    return diagnostics;
  }

  function startStatsPolling(): void {
    if (statsTimer) clearInterval(statsTimer);
    statsTimer = setInterval(() => {
      void collectDiagnosticsNow();
    }, statsIntervalMs);
  }

  function scheduleTokenRefresh(refreshAfterMs: number, epoch: number): void {
    if (tokenRefreshTimer) clearTimeout(tokenRefreshTimer);
    tokenRefreshTimer = setTimeout(
      () => {
        void refreshToken(epoch);
      },
      Math.max(5_000, refreshAfterMs),
    );
  }

  async function refreshToken(epoch: number): Promise<void> {
    if (disposed || epoch !== sessionEpoch || !lastJoinOpts) return;
    if (state !== 'connected' && state !== 'reconnecting') return;
    try {
      const tokenRes = await api.issueToken(lastJoinOpts.callId, {
        displayName: lastJoinOpts.displayName,
        joinToken: lastJoinOpts.joinToken,
        invite: lastJoinOpts.invite,
        guestResumeToken,
      });
      if (disposed || epoch !== sessionEpoch) return;
      if (tokenRes.guestResumeToken) guestResumeToken = tokenRes.guestResumeToken;
      tokenExpiresAt = tokenRes.expiresAt;
      scheduleTokenRefresh(tokenRes.refreshAfterMs, epoch);
      emit();
    } catch (err) {
      if (disposed || epoch !== sessionEpoch) return;
      const ce = normalizeCallError(err);
      recordError(ce);
      if (isFatalCallErrorCode(ce.code)) {
        await failAndCleanup(ce, epoch);
      } else {
        scheduleTokenRefresh(15_000, epoch);
        emit();
      }
    }
  }

  async function failAndCleanup(err: CallError, epoch: number): Promise<void> {
    if (epoch !== sessionEpoch) return;
    clearTimers();
    media.disposeAll();
    wantMic = false;
    wantCam = false;
    audioPlaybackBlocked = false;
    tokenExpiresAt = null;
    participants = [];
    recordError(err);
    disconnectReason = err.message;
    state = 'failed';
    await transport.disconnect().catch(() => {});
    emit();
  }

  function scheduleReconnect(code: CallErrorCode, reason: string, epoch: number): void {
    if (disposed || epoch !== sessionEpoch || !lastJoinOpts) return;
    const delay = reconnectPolicy.nextDelay(code, reason);
    if (delay === null) {
      const exhausted = isFatalCallErrorCode(code)
        ? describeCallError(code, reason)
        : describeCallError('reconnect-exhausted');
      void failAndCleanup(exhausted, epoch);
      return;
    }
    state = 'reconnecting';
    disconnectReason = reason;
    emit();
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void attemptReconnect(epoch);
    }, delay);
  }

  async function attemptReconnect(epoch: number): Promise<void> {
    if (disposed || epoch !== sessionEpoch || !lastJoinOpts) return;
    // Состояние сети из браузера может устареть. Получение токена проверит наш сервис.
    try {
      const tokenRes = await api.issueToken(lastJoinOpts.callId, {
        displayName: lastJoinOpts.displayName,
        joinToken: lastJoinOpts.joinToken,
        invite: lastJoinOpts.invite,
        guestResumeToken,
      });
      if (disposed || epoch !== sessionEpoch) return;
      if (tokenRes.guestResumeToken) guestResumeToken = tokenRes.guestResumeToken;
      tokenExpiresAt = tokenRes.expiresAt;

      await transport.connect(tokenRes.url, tokenRes.token);
      if (disposed || epoch !== sessionEpoch) {
        await transport.disconnect().catch(() => {});
        return;
      }
      const micTrack = media.getMicTrack();
      if (micTrack && wantMic) {
        await transport.publishAudio(micTrack);
        if (media.isMicMuted()) await transport.setAudioMuted(true);
      }
      const camTrack = media.getCameraTrack();
      if (camTrack && wantCam) {
        await transport.publishVideo(camTrack, videoQualityPreset);
        if (media.isCameraMuted()) await transport.setVideoMuted(true);
      }
      reconnectPolicy.markRecovered();
      state = 'connected';
      disconnectReason = null;
      lastError = null;
      scheduleTokenRefresh(tokenRes.refreshAfterMs, epoch);
      startStatsPolling();
      emit();
    } catch (err) {
      if (disposed || epoch !== sessionEpoch) return;
      const ce = normalizeCallError(err);
      recordError(ce);
      scheduleReconnect(ce.code, ce.message, epoch);
    }
  }

  async function handleHardwareTrackEnded(kind: 'audio' | 'video'): Promise<void> {
    if (state !== 'connected' && state !== 'reconnecting') return;
    if (kind === 'audio') {
      wantMic = false;
      await transport.unpublishAudio().catch(() => {});
      recordError(describeCallError('device-disconnected', 'Микрофон был отключён во время звонка.'));
    } else {
      wantCam = false;
      await transport.unpublishVideo().catch(() => {});
      recordError(describeCallError('device-disconnected', 'Камера была отключена во время звонка.'));
    }
    void devices.refresh();
    emit();
  }

  const unsubPerms = permissions.onChange(() => emit());
  const unsubRevoked = permissions.onRevoked((kind) => {
    if (kind === 'microphone') {
      wantMic = false;
      media.stopMicrophone();
      void transport.unpublishAudio().catch(() => {});
      recordError(describeCallError('permission-revoked', 'Разрешение на микрофон было отозвано.'));
    } else {
      wantCam = false;
      media.stopCamera();
      void transport.unpublishVideo().catch(() => {});
      recordError(describeCallError('permission-revoked', 'Разрешение на камеру было отозвано.'));
    }
    emit();
  });

  const unsubDevices = devices.onChange(() => emit());
  const unsubLostDevice = devices.onActiveDeviceLost((kind) => {
    if (state !== 'connected' && state !== 'reconnecting') return;
    if (kind === 'audioinput' && media.getRawMicTrack()) {
      wantMic = false;
      media.stopMicrophone();
      void transport.unpublishAudio().catch(() => {});
      recordError(describeCallError('device-disconnected', 'Выбранный микрофон отключён.'));
      emit();
    } else if (kind === 'videoinput' && media.getCameraTrack()) {
      wantCam = false;
      media.stopCamera();
      void transport.unpublishVideo().catch(() => {});
      recordError(describeCallError('device-disconnected', 'Выбранная камера отключена.'));
      emit();
    } else if (kind === 'audiooutput') {
      void transport.switchAudioOutput('default');
      emit();
    }
  });

  transport.setEvents({
    onStateChange(next, detail) {
      if (disposed) return;
      networkHint = false;
      if (next === 'reconnecting') {
        if (state === 'connected') {
          state = 'reconnecting';
          reconnectPolicy.recordExternalEvent({
            attempt: reconnectPolicy.getAttempts() + 1,
            reason: detail || 'Переподключение к медиасерверу',
            outcome: 'scheduled',
          });
          emit();
        }
      } else if (next === 'connected') {
        if (state === 'reconnecting') {
          reconnectPolicy.markRecovered();
          state = 'connected';
          disconnectReason = null;
          emit();
        }
      }
    },
    onDisconnected(ev) {
      if (disposed || state === 'idle' || state === 'disconnected' || state === 'disconnecting' || state === 'failed') {
        return;
      }
      networkHint = false;
      const epoch = sessionEpoch;
      if (ev.reason === 'host-ended' || ev.reason === 'kicked' || ev.reason === 'duplicate-identity') {
        clearTimers();
        media.disposeAll();
        wantMic = false;
        wantCam = false;
        participants = [];
        const code: CallErrorCode =
          ev.reason === 'host-ended'
            ? 'host-ended'
            : ev.reason === 'duplicate-identity'
              ? 'duplicate-identity'
              : 'call-access-denied';
        recordError(describeCallError(code, ev.message));
        disconnectReason = ev.message;
        state = 'disconnected';
        emit();
        return;
      }
      if (ev.reason === 'client-initiated') return;
      scheduleReconnect('connection-failed', ev.message, epoch);
    },
    onParticipantsChanged(next) {
      participants = next;
      emit();
    },
    onAudioPlaybackChanged(canPlay) {
      audioPlaybackBlocked = !canPlay;
      emit();
    },
    onError(err) {
      recordError(normalizeCallError(err));
      emit();
    },
  });

  let networkHint = false;
  const onOffline = async () => {
    if (state !== 'connected') return;
    const epoch = sessionEpoch;
    try {
      await api.getConfig();
      return;
    } catch {
      /* Проверка нашего API не удалась */
    }
    if (state === 'connected' && epoch === sessionEpoch && !disposed && !navigator.onLine) {
      networkHint = true;
      state = 'reconnecting';
      disconnectReason = 'Нет связи с сервисом звонков';
      reconnectPolicy.recordExternalEvent({
        attempt: reconnectPolicy.getAttempts() + 1,
        reason: 'network-offline',
        outcome: 'scheduled',
      });
      emit();
    }
  };

  const onOnline = () => {
    if (networkHint && state === 'reconnecting' && !reconnectTimer) {
      const epoch = sessionEpoch;
      void api
        .getConfig()
        .then(() => {
          if (networkHint && state === 'reconnecting' && !reconnectTimer && epoch === sessionEpoch && !disposed) {
            networkHint = false;
            state = 'connected';
            disconnectReason = null;
            emit();
          }
        })
        .catch(() => {});
    }
    if (state === 'reconnecting' && reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
      void attemptReconnect(sessionEpoch);
    }
  };

  const onPageLeave = () => {
    sessionEpoch++;
    clearTimers();
    media.disposeAll();
    if (state === 'connecting' || state === 'connected' || state === 'reconnecting') {
      state = 'disconnected';
      participants = [];
      emit();
      void transport.disconnect().catch(() => {});
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener('pagehide', onPageLeave);
    // Отменённый выход со страницы не должен обрывать звонок.
  }

  return {
    getSnapshot,

    subscribe(listener) {
      listeners.add(listener);
      listener(getSnapshot());
      return () => listeners.delete(listener);
    },

    async refreshEnvironment() {
      await Promise.all([permissions.refresh(), devices.refresh()]);
      emit();
    },

    async join(options) {
      if (disposed) return;
      const epoch = ++sessionEpoch;
      clearTimers();
      reconnectPolicy.clearAll();
      statsSample = null;
      errorLog = [];
      lastError = null;
      disconnectReason = null;
      diagnostics = emptyDiagnosticsSnapshot(now());
      lastJoinOpts = { ...options };
      wantMic = options.withMicrophone;
      wantCam = Boolean(options.withCamera);
      state = 'connecting';
      emit();

      try {
        const { call } = await api.getCall(options.callId, { joinToken: options.joinToken, invite: options.invite });
        if (disposed || epoch !== sessionEpoch) return;
        if (call.status !== 'active') throw describeCallError('call-ended');
        callInfo = call;
        let micTrack: MediaStreamTrack | null = null;
        if (options.withMicrophone) {
          try {
            micTrack = await media.acquireMicrophone(devices.getState().activeAudioInputId || undefined);
            permissions.markGranted('microphone');
          } catch (err) {
            const ce = normalizeCallError(err);
            if (ce.code === 'permission-denied') permissions.markDenied('microphone');
            throw ce;
          }
        }
        if (disposed || epoch !== sessionEpoch) {
          media.disposeAll();
          return;
        }

        let camTrack: MediaStreamTrack | null = null;
        if (options.withCamera) {
          try {
            camTrack = await media.acquireCamera(devices.getState().activeVideoInputId || undefined);
            permissions.markGranted('camera');
          } catch (err) {
            // Отказ камеры не должен срывать голосовой звонок
            const ce = normalizeCallError(err);
            if (ce.code === 'permission-denied') permissions.markDenied('camera');
            wantCam = false;
            recordError(ce);
          }
        }
        if (disposed || epoch !== sessionEpoch) {
          media.disposeAll();
          return;
        }

        const tokenRes = await api.issueToken(options.callId, {
          displayName: options.displayName,
          joinToken: options.joinToken,
          invite: options.invite,
          guestResumeToken,
        });
        if (disposed || epoch !== sessionEpoch) return;
        localIdentity = tokenRes.identity;
        role = tokenRes.role;
        tokenExpiresAt = tokenRes.expiresAt;
        if (tokenRes.guestResumeToken) guestResumeToken = tokenRes.guestResumeToken;
        await transport.connect(tokenRes.url, tokenRes.token);
        if (disposed || epoch !== sessionEpoch) {
          media.disposeAll();
          await transport.disconnect().catch(() => {});
          return;
        }

        if (micTrack) {
          await transport.publishAudio(micTrack);
        }
        if (camTrack) {
          await transport.publishVideo(camTrack, videoQualityPreset);
        }

        const outId = devices.getState().activeAudioOutputId;
        if (outId) {
          await transport.switchAudioOutput(outId);
        }

        await devices.refresh();
        state = 'connected';
        scheduleTokenRefresh(tokenRes.refreshAfterMs, epoch);
        startStatsPolling();
        emit();
        setTimeout(() => {
          if (!disposed && epoch === sessionEpoch && state === 'connected') {
            void collectDiagnosticsNow();
          }
        }, 400);
      } catch (err) {
        if (disposed || epoch !== sessionEpoch) return;
        const ce = normalizeCallError(err);
        await failAndCleanup(ce, epoch);
      }
    },

    async leave(reason) {
      if (state === 'idle' || state === 'disconnected') {
        media.disposeAll();
        return;
      }
      sessionEpoch++;
      state = 'disconnecting';
      disconnectReason = reason ?? null;
      emit();
      clearTimers();
      media.disposeAll();
      wantMic = false;
      wantCam = false;
      audioPlaybackBlocked = false;
      tokenExpiresAt = null;
      participants = [];
      await transport.disconnect().catch(() => {});
      state = 'disconnected';
      emit();
    },

    async endCall() {
      const id = callInfo?.id;
      if (!id || role !== 'host') return;
      callInfo = (await api.endCall(id)).call;
      await this.leave('Организатор завершил звонок.');
    },

    async setMicrophoneEnabled(enabled) {
      if (state !== 'connected' && state !== 'reconnecting') return false;
      if (!enabled) {
        wantMic = false;
        media.setMicMuted(true);
        await transport.setAudioMuted(true).catch(() => {});
        emit();
        return false;
      }
      wantMic = true;
      const existing = media.getMicTrack();
      if (existing && media.getRawMicTrack()?.readyState === 'live') {
        media.setMicMuted(false);
        await transport.setAudioMuted(false);
        emit();
        return true;
      }
      try {
        const track = await media.acquireMicrophone(devices.getState().activeAudioInputId || undefined);
        permissions.markGranted('microphone');
        await transport.publishAudio(track);
        await devices.refresh();
        emit();
        return true;
      } catch (err) {
        wantMic = false;
        const ce = normalizeCallError(err);
        if (ce.code === 'permission-denied') permissions.markDenied('microphone');
        recordError(ce);
        emit();
        return false;
      }
    },

    toggleMicrophone() {
      return this.setMicrophoneEnabled(!computeMicEnabled());
    },

    async setCameraEnabled(enabled) {
      if (state !== 'connected' && state !== 'reconnecting') return false;
      if (!enabled) {
        wantCam = false;
        await transport.unpublishVideo().catch(() => {});
        media.stopCamera();
        emit();
        return false;
      }
      wantCam = true;
      const existing = media.getCameraTrack();
      if (existing && existing.readyState === 'live') {
        media.setCameraMuted(false);
        await transport.setVideoMuted(false);
        emit();
        return true;
      }
      try {
        const track = await media.acquireCamera(devices.getState().activeVideoInputId || undefined);
        permissions.markGranted('camera');
        await transport.publishVideo(track, videoQualityPreset);
        await devices.refresh();
        emit();
        return true;
      } catch (err) {
        wantCam = false;
        const ce = normalizeCallError(err);
        if (ce.code === 'permission-denied') permissions.markDenied('camera');
        recordError(ce);
        emit();
        return false;
      }
    },

    toggleCamera() {
      return this.setCameraEnabled(!computeCameraEnabled());
    },

    async selectAudioInput(deviceId) {
      devices.setActiveDevice('audioinput', deviceId);
      if (media.getRawMicTrack() && (state === 'connected' || state === 'reconnecting')) {
        const wasMuted = media.isMicMuted();
        try {
          const track = await media.acquireMicrophone(deviceId || undefined);
          if (wasMuted) media.setMicMuted(true);
          await transport.replaceAudioTrack(track);
          if (wasMuted) await transport.setAudioMuted(true);
        } catch (err) {
          recordError(normalizeCallError(err));
        }
      }
      emit();
    },

    async selectVideoInput(deviceId) {
      devices.setActiveDevice('videoinput', deviceId);
      if (media.getCameraTrack() && (state === 'connected' || state === 'reconnecting')) {
        try {
          const track = await media.acquireCamera(deviceId || undefined);
          await transport.replaceVideoTrack(track);
        } catch (err) {
          recordError(normalizeCallError(err));
        }
      }
      emit();
    },

    async selectAudioOutput(deviceId) {
      devices.setActiveDevice('audiooutput', deviceId);
      const ok = await transport.switchAudioOutput(deviceId || 'default');
      emit();
      return ok;
    },

    async updateAudioSettings(patch) {
      try {
        const updated = await media.setAudioSettings(patch, devices.getState().activeAudioInputId || undefined);
        if (updated && (state === 'connected' || state === 'reconnecting')) {
          await transport.replaceAudioTrack(updated);
          if (media.isMicMuted()) await transport.setAudioMuted(true);
        }
      } catch (err) {
        recordError(normalizeCallError(err));
      }
      emit();
    },

    async setAudioProcessor(id) {
      const prevMuted = media.isMicMuted();
      const res = await media.setAudioProcessor(id);
      if (res.fallbackReason) {
        recordError(
          new CallError(
            'unknown',
            `Не удалось включить аудиопроцессор (${res.fallbackReason}), используется стандартная обработка`,
            true,
          ),
        );
      }
      if (res.track && (state === 'connected' || state === 'reconnecting')) {
        await transport.replaceAudioTrack(res.track);
        if (prevMuted) await transport.setAudioMuted(true);
      }
      emit();
    },

    registerAudioProcessor(processor) {
      media.registerAudioProcessor(processor);
    },

    async setVideoQualityPreset(preset) {
      videoQualityPreset = preset;
      if (state === 'connected' || state === 'reconnecting') {
        await transport.setVideoQualityPreset(preset).catch(() => {});
      }
      emit();
    },

    async unlockAudioPlayback() {
      await transport.startAudioPlayback().catch(() => {});
      audioPlaybackBlocked = false;
      emit();
    },

    collectDiagnosticsNow,

    exportReport() {
      return exportAnonymizedReport(
        {
          ...diagnostics,
          reconnectEvents: reconnectPolicy.getEvents(),
          errors: [...errorLog],
        },
        {
          state,
          callStatus: callInfo?.status ?? null,
          role,
          participantCount: participants.length,
          audioProcessorId: media.getAudioProcessorId(),
          videoQualityPreset,
          audioSettings: media.getAudioSettings(),
        },
      );
    },

    async dispose() {
      if (disposed) return;
      disposed = true;
      sessionEpoch++;
      clearTimers();
      media.disposeAll();
      unsubPerms();
      unsubRevoked();
      unsubDevices();
      unsubLostDevice();
      if (typeof window !== 'undefined') {
        window.removeEventListener('offline', onOffline);
        window.removeEventListener('online', onOnline);
        window.removeEventListener('pagehide', onPageLeave);
      }
      await transport.dispose().catch(() => {});
      permissions.dispose();
      devices.dispose();
      listeners.clear();
    },
  };
}

export function defaultCallAudioSettings(): AudioProcessingSettings {
  return defaultAudioSettings();
}
