import type { AudioProcessorId } from './types';

export interface AudioProcessorContext {
  ensureAudioContext(): AudioContext;
  /** Сигнал на случай асинхронного сбоя Worklet/WASM процессора во время звонка. */
  onRuntimeError(err: unknown): void;
}

export interface AudioProcessorHandle {
  readonly id: AudioProcessorId;
  readonly track: MediaStreamTrack;
  dispose(): void;
}

/**
 * Контракт сменного аудиопроцессора для исходящего микрофонного потока.
 * Будущие модули (например, Fast-DPDFNet на AudioWorklet + Web Worker + WASM / ONNX Runtime Web)
 * подключаются через этот интерфейс динамическим импортом мимо основного бандла.
 */
export interface AudioTrackProcessor {
  readonly id: AudioProcessorId;
  readonly label: string;
  create(sourceTrack: MediaStreamTrack, ctx: AudioProcessorContext): Promise<AudioProcessorHandle>;
}

/** Описание будущего нейросетевого шумоподавителя без включения весов и runtime в основной бандл. */
export interface ExternalDenoiserSpec {
  id: string;
  label: string;
  workletModuleUrl: string;
  workerModuleUrl?: string;
  wasmOrOnnxBaseUrl?: string;
  loader: () => Promise<AudioTrackProcessor>;
}

export const STANDARD_PROCESSOR: AudioTrackProcessor = {
  id: 'standard',
  label: 'Стандартная обработка WebRTC',
  async create(sourceTrack) {
    return {
      id: 'standard',
      track: sourceTrack,
      dispose() {
        /* источник принадлежит MediaManager */
      },
    };
  },
};

export const VOICE_HIGHPASS_PROCESSOR: AudioTrackProcessor = {
  id: 'voice-highpass',
  label: 'Фильтр речи (Web Audio highpass 85 Гц)',
  async create(sourceTrack, ctx) {
    const audioCtx = ctx.ensureAudioContext();
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }
    const stream = new MediaStream([sourceTrack]);
    const source = audioCtx.createMediaStreamSource(stream);
    const highpass = audioCtx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 85;
    highpass.Q.value = 0.707;

    const compressor = audioCtx.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 20;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.15;

    const destination = audioCtx.createMediaStreamDestination();
    source.connect(highpass);
    highpass.connect(compressor);
    compressor.connect(destination);

    const processedTrack = destination.stream.getAudioTracks()[0];
    if (!processedTrack) {
      source.disconnect();
      highpass.disconnect();
      compressor.disconnect();
      throw new Error('AudioDestination не создал аудиотрек');
    }
    processedTrack.enabled = sourceTrack.enabled;

    return {
      id: 'voice-highpass',
      track: processedTrack,
      dispose() {
        try {
          source.disconnect();
        } catch {
          /* уже отключено */
        }
        try {
          highpass.disconnect();
        } catch {
          /* уже отключено */
        }
        try {
          compressor.disconnect();
        } catch {
          /* уже отключено */
        }
        try {
          processedTrack.stop();
        } catch {
          /* уже остановлено */
        }
      },
    };
  },
};

export interface AudioPipelineApplyResult {
  track: MediaStreamTrack | null;
  activeId: AudioProcessorId;
  fallbackReason: string | null;
}

export interface AudioPipelineManager {
  register(processor: AudioTrackProcessor): void;
  getActiveId(): AudioProcessorId;
  getProcessedTrack(): MediaStreamTrack | null;
  getFallbackReason(): string | null;
  apply(sourceTrack: MediaStreamTrack | null, requestedId: AudioProcessorId): Promise<AudioPipelineApplyResult>;
  dispose(): void;
}

export interface AudioPipelineOptions {
  createAudioContext?: () => AudioContext;
  onFallback?: (requestedId: AudioProcessorId, reason: string) => void;
  onTrackFallback?: (track: MediaStreamTrack, reason: string) => void;
}

export function createAudioPipelineManager(opts: AudioPipelineOptions = {}): AudioPipelineManager {
  const registry = new Map<AudioProcessorId, AudioTrackProcessor>([
    [STANDARD_PROCESSOR.id, STANDARD_PROCESSOR],
    [
      'raw',
      {
        ...STANDARD_PROCESSOR,
        id: 'raw',
        label: 'Исходный звук',
        async create(track, context) {
          return { ...(await STANDARD_PROCESSOR.create(track, context)), id: 'raw' };
        },
      },
    ],
    [VOICE_HIGHPASS_PROCESSOR.id, VOICE_HIGHPASS_PROCESSOR],
  ]);

  let audioCtx: AudioContext | null = null;
  let activeHandle: AudioProcessorHandle | null = null;
  let currentSource: MediaStreamTrack | null = null;
  let activeId: AudioProcessorId = 'standard';
  let fallbackReason: string | null = null;
  let generation = 0;

  function ensureAudioContext(): AudioContext {
    if (audioCtx) return audioCtx;
    if (opts.createAudioContext) {
      audioCtx = opts.createAudioContext();
      return audioCtx;
    }
    const Ctor =
      typeof AudioContext !== 'undefined'
        ? AudioContext
        : (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error('AudioContext недоступен в этом окружении');
    audioCtx = new Ctor();
    return audioCtx;
  }

  function releaseHandle(): void {
    if (activeHandle) {
      try {
        activeHandle.dispose();
      } catch {
        /* уборка не должна ронять звонок */
      }
      activeHandle = null;
    }
  }

  async function apply(
    sourceTrack: MediaStreamTrack | null,
    requestedId: AudioProcessorId,
  ): Promise<AudioPipelineApplyResult> {
    const request = ++generation;
    currentSource = sourceTrack;
    fallbackReason = null;

    if (!sourceTrack) {
      releaseHandle();
      activeId = registry.has(requestedId) ? requestedId : 'standard';
      return { track: null, activeId, fallbackReason: null };
    }

    const processor = registry.get(requestedId) ?? STANDARD_PROCESSOR;
    try {
      const handle = await processor.create(sourceTrack, {
        ensureAudioContext,
        onRuntimeError: (err) => {
          if (activeHandle !== handle || !currentSource) return;
          const reason = err instanceof Error ? err.message : 'Сбой аудиопроцессора';
          void apply(currentSource, 'standard').then((res) => {
            if (res.track) opts.onTrackFallback?.(res.track, reason);
          });
        },
      });
      if (request !== generation) {
        handle.dispose();
        return { track: activeHandle?.track ?? null, activeId, fallbackReason };
      }
      releaseHandle();
      activeHandle = handle;
      activeId = handle.id;
      return { track: handle.track, activeId, fallbackReason: null };
    } catch (err) {
      const reason = err instanceof Error && err.message ? err.message : 'Не удалось запустить аудиопроцессор';
      if (request !== generation) return { track: activeHandle?.track ?? null, activeId, fallbackReason };
      const fallbackHandle = await STANDARD_PROCESSOR.create(sourceTrack, {
        ensureAudioContext,
        onRuntimeError: () => {},
      });
      if (request !== generation) return { track: activeHandle?.track ?? null, activeId, fallbackReason };
      releaseHandle();
      fallbackReason = reason;
      activeId = 'standard';
      activeHandle = fallbackHandle;
      opts.onFallback?.(requestedId, reason);
      return { track: fallbackHandle.track, activeId: 'standard', fallbackReason: reason };
    }
  }

  return {
    register(processor) {
      registry.set(processor.id, processor);
    },
    getActiveId: () => activeId,
    getProcessedTrack: () => activeHandle?.track ?? null,
    getFallbackReason: () => fallbackReason,
    apply,
    dispose() {
      generation++;
      currentSource = null;
      releaseHandle();
      if (audioCtx) {
        const ctx = audioCtx;
        audioCtx = null;
        void ctx.close?.().catch(() => {});
      }
    },
  };
}
