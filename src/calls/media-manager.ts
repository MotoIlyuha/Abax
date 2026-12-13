import { createAudioPipelineManager, type AudioPipelineManager, type AudioTrackProcessor } from './audio-pipeline';
import { describeCallError, normalizeCallError } from './errors';
import type { AudioProcessingSettings, AudioProcessorId } from './types';

export interface MediaManagerOptions {
  pipeline?: AudioPipelineManager;
  onAudioLevel?: (level: number) => void;
  onTrackEnded?: (kind: 'audio' | 'video') => void;
  onProcessorFallback?: (track: MediaStreamTrack, reason: string) => void;
}

export interface MediaManager {
  getAudioSettings(): AudioProcessingSettings;
  getAudioProcessorId(): AudioProcessorId;
  getProcessorFallbackReason(): string | null;
  getMicTrack(): MediaStreamTrack | null;
  getRawMicTrack(): MediaStreamTrack | null;
  getCameraTrack(): MediaStreamTrack | null;
  isMicMuted(): boolean;
  isCameraMuted(): boolean;
  acquireMicrophone(deviceId?: string, settings?: Partial<AudioProcessingSettings>): Promise<MediaStreamTrack>;
  acquireCamera(deviceId?: string): Promise<MediaStreamTrack>;
  setMicMuted(muted: boolean): void;
  setCameraMuted(muted: boolean): void;
  setAudioSettings(next: Partial<AudioProcessingSettings>, deviceId?: string): Promise<MediaStreamTrack | null>;
  setAudioProcessor(
    id: AudioProcessorId,
  ): Promise<{ track: MediaStreamTrack | null; activeId: AudioProcessorId; fallbackReason: string | null }>;
  registerAudioProcessor(processor: AudioTrackProcessor): void;
  stopMicrophone(): void;
  stopCamera(): void;
  disposeAll(): void;
}

export function defaultAudioSettings(): AudioProcessingSettings {
  return {
    noiseSuppression: true,
    echoCancellation: true,
    autoGainControl: true,
  };
}

function buildAudioConstraints(
  deviceId: string | undefined,
  settings: AudioProcessingSettings,
  processor: AudioProcessorId,
): MediaTrackConstraints {
  return {
    ...(deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : {}),
    noiseSuppression: processor !== 'raw' && processor !== 'rnnoise-wasm' && settings.noiseSuppression,
    echoCancellation: processor !== 'raw' && settings.echoCancellation,
    autoGainControl: processor !== 'raw' && settings.autoGainControl,
  };
}

function buildVideoConstraints(deviceId: string | undefined): MediaTrackConstraints {
  return {
    ...(deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : {}),
    width: { ideal: 1280, max: 1920 },
    height: { ideal: 720, max: 1080 },
    frameRate: { ideal: 24, max: 30 },
  };
}

function stopTrackSafe(track: MediaStreamTrack | null): void {
  if (!track) return;
  track.onended = null;
  try {
    track.stop();
  } catch {
    /* трек уже остановлен */
  }
}

export function createMediaManager(opts: MediaManagerOptions = {}): MediaManager {
  let rawMicTrack: MediaStreamTrack | null = null;
  let activeMicTrack: MediaStreamTrack | null = null;
  let cameraTrack: MediaStreamTrack | null = null;
  let micMuted = false;
  let cameraMuted = false;
  let audioSettings: AudioProcessingSettings = defaultAudioSettings();
  let requestedProcessorId: AudioProcessorId = 'standard';

  let meterCtx: AudioContext | null = null;
  let meterSource: MediaStreamAudioSourceNode | null = null;
  let meterAnalyser: AnalyserNode | null = null;
  let meterTimer: ReturnType<typeof setInterval> | null = null;

  const pipeline =
    opts.pipeline ??
    createAudioPipelineManager({
      onTrackFallback: (track, reason) => {
        requestedProcessorId = 'standard';
        activeMicTrack = track;
        void applyModeConstraints(track, 'standard').then(() => {
          if (rawMicTrack === track) opts.onProcessorFallback?.(track, reason);
        });
      },
    });

  async function applyModeConstraints(track: MediaStreamTrack, processor: AudioProcessorId): Promise<void> {
    await track
      .applyConstraints?.({
        ...track.getConstraints?.(),
        ...buildAudioConstraints(undefined, audioSettings, processor),
      })
      .catch(() => {});
  }

  function ensureMediaDevices(): MediaDevices {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw describeCallError('media-unsupported');
    }
    return navigator.mediaDevices;
  }

  function stopMeter(): void {
    if (meterTimer) {
      clearInterval(meterTimer);
      meterTimer = null;
    }
    if (meterSource) {
      try {
        meterSource.disconnect();
      } catch {
        /* уже отключено */
      }
      meterSource = null;
    }
    meterAnalyser = null;
    if (meterCtx) {
      const ctx = meterCtx;
      meterCtx = null;
      void ctx.close?.().catch(() => {});
    }
    opts.onAudioLevel?.(0);
  }

  function startMeter(track: MediaStreamTrack): void {
    stopMeter();
    if (!opts.onAudioLevel) return;
    const Ctor =
      typeof AudioContext !== 'undefined'
        ? AudioContext
        : (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      const source = ctx.createMediaStreamSource(new MediaStream([track]));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      meterCtx = ctx;
      meterSource = source;
      meterAnalyser = analyser;
      meterTimer = setInterval(() => {
        if (!meterAnalyser || !rawMicTrack || rawMicTrack.readyState !== 'live' || micMuted) {
          opts.onAudioLevel?.(0);
          return;
        }
        meterAnalyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const sample = (data[i] - 128) / 128;
          sum += sample * sample;
        }
        const rms = Math.sqrt(sum / data.length);
        opts.onAudioLevel?.(Math.min(1, Number((rms * 2.5).toFixed(3))));
      }, 120);
    } catch {
      stopMeter();
    }
  }

  function stopMicrophone(): void {
    stopMeter();
    void pipeline.apply(null, requestedProcessorId);
    stopTrackSafe(activeMicTrack !== rawMicTrack ? activeMicTrack : null);
    stopTrackSafe(rawMicTrack);
    rawMicTrack = null;
    activeMicTrack = null;
    micMuted = false;
  }

  function stopCamera(): void {
    stopTrackSafe(cameraTrack);
    cameraTrack = null;
    cameraMuted = false;
  }

  async function acquireMicrophone(
    deviceId?: string,
    settingsPatch?: Partial<AudioProcessingSettings>,
  ): Promise<MediaStreamTrack> {
    const mediaDevices = ensureMediaDevices();
    if (settingsPatch) audioSettings = { ...audioSettings, ...settingsPatch };
    let stream: MediaStream;
    try {
      stream = await mediaDevices.getUserMedia({
        audio: buildAudioConstraints(deviceId, audioSettings, requestedProcessorId),
        video: false,
      });
    } catch (err) {
      throw normalizeCallError(err);
    }
    const newRaw = stream.getAudioTracks()[0];
    if (!newRaw) throw describeCallError('device-not-found');
    for (const extra of stream.getTracks()) {
      if (extra !== newRaw) stopTrackSafe(extra);
    }

    stopMicrophone();
    rawMicTrack = newRaw;
    micMuted = false;
    newRaw.enabled = true;
    newRaw.onended = () => {
      if (rawMicTrack !== newRaw) return;
      stopMicrophone();
      opts.onTrackEnded?.('audio');
    };
    const res = await pipeline.apply(newRaw, requestedProcessorId);
    if (rawMicTrack !== newRaw) throw describeCallError('device-not-found');
    if (res.fallbackReason) {
      requestedProcessorId = 'standard';
      await applyModeConstraints(newRaw, 'standard');
    }
    activeMicTrack = res.track ?? newRaw;
    startMeter(newRaw);
    return activeMicTrack;
  }

  async function acquireCamera(deviceId?: string): Promise<MediaStreamTrack> {
    const mediaDevices = ensureMediaDevices();
    let stream: MediaStream;
    try {
      stream = await mediaDevices.getUserMedia({
        audio: false,
        video: buildVideoConstraints(deviceId),
      });
    } catch (err) {
      throw normalizeCallError(err);
    }
    const newCam = stream.getVideoTracks()[0];
    if (!newCam) throw describeCallError('device-not-found');
    for (const extra of stream.getTracks()) {
      if (extra !== newCam) stopTrackSafe(extra);
    }

    stopCamera();
    cameraTrack = newCam;
    cameraMuted = false;
    newCam.enabled = true;
    newCam.onended = () => {
      if (cameraTrack !== newCam) return;
      stopCamera();
      opts.onTrackEnded?.('video');
    };
    return newCam;
  }

  return {
    getAudioSettings: () => ({ ...audioSettings }),
    getAudioProcessorId: () => pipeline.getActiveId(),
    getProcessorFallbackReason: () => pipeline.getFallbackReason(),
    getMicTrack: () => activeMicTrack,
    getRawMicTrack: () => rawMicTrack,
    getCameraTrack: () => cameraTrack,
    isMicMuted: () => micMuted,
    isCameraMuted: () => cameraMuted,
    acquireMicrophone,
    acquireCamera,

    setMicMuted(muted) {
      micMuted = muted;
      if (rawMicTrack) rawMicTrack.enabled = !muted;
      if (activeMicTrack && activeMicTrack !== rawMicTrack) activeMicTrack.enabled = !muted;
      if (muted) opts.onAudioLevel?.(0);
    },

    setCameraMuted(muted) {
      cameraMuted = muted;
      if (cameraTrack) cameraTrack.enabled = !muted;
    },

    async setAudioSettings(next, deviceId) {
      audioSettings = { ...audioSettings, ...next };
      if (!rawMicTrack) return null;
      const constraints = buildAudioConstraints(deviceId, audioSettings, requestedProcessorId);
      try {
        if (typeof rawMicTrack.applyConstraints === 'function') {
          await rawMicTrack.applyConstraints(constraints);
          return activeMicTrack;
        }
      } catch {
        /* если драйвер не умеет менять constraints на лету — перезахватим микрофон */
      }
      const wasMuted = micMuted;
      const track = await acquireMicrophone(deviceId);
      if (wasMuted) {
        micMuted = true;
        if (rawMicTrack) rawMicTrack.enabled = false;
        if (activeMicTrack) activeMicTrack.enabled = false;
      }
      return track;
    },

    async setAudioProcessor(id) {
      requestedProcessorId = id;
      const source = rawMicTrack;
      const res = await pipeline.apply(source, id);
      if (source !== rawMicTrack || id !== requestedProcessorId) return { ...res, track: null };
      if (res.fallbackReason) requestedProcessorId = 'standard';
      if (source) await applyModeConstraints(source, res.activeId);
      if (source !== rawMicTrack) return { ...res, track: null };
      activeMicTrack = res.track ?? rawMicTrack;
      if (activeMicTrack) activeMicTrack.enabled = !micMuted;
      return res;
    },

    registerAudioProcessor(processor) {
      pipeline.register(processor);
    },

    stopMicrophone,
    stopCamera,

    disposeAll() {
      stopMicrophone();
      stopCamera();
      pipeline.dispose();
    },
  };
}
