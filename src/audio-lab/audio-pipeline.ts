/**
 * Контроллер экспериментального аудиотракта шумоподавления для `/labs/audio`.
 *
 * Ключевые гарантии:
 * - Микрофон запрашивается и обрабатывается только после явного действия пользователя.
 * - Ни один байт аудио не отправляется на сторонние серверы.
 * - Прослушивание микрофона в динамики выключено по умолчанию (защита от акустической обратной связи)
 *   и при явном включении проходит через ограничитель усиления (DynamicsCompressorNode).
 * - При выборе нейросетевого режима WebRTC noiseSuppression принудительно отключается
 *   (если пользователь явно не выбрал диагностический режим сравнения двойного подавления).
 * - На выходе формируется готовый обработанный MediaStreamTrack (MediaStreamAudioDestinationNode),
 *   пригодный для подключения к WebRTC / LiveKit; при недоступности или ошибке модели
 *   выполняется мгновенный откат на стандартный аудиопоток (bypass).
 */

import asyncifyWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import denoiserWorkletUrl from './denoiser-worklet.js?url';
import type { LatencyEstimate } from './dpdfnet-core';
import type { ChunkTimingSummary } from './stats';
import type { ExecutionBackend, ModelInitSummary, WorkerCommand, WorkerEvent } from './worker-protocol';

export type ProcessingMode =
  | 'raw' // Исходный звук (без шумоподавления)
  | 'webrtc' // Стандартное шумоподавление браузерного WebRTC
  | 'fast-dpdfnet' // Fast-DPDFNet INT8 / FP32 (ONNX Runtime Web WASM)
  | 'rnnoise' // RNNoise WASM (48 кГц, 132 КБ)
  | 'dfn3' // DeepFilterNet3 WASM (48 кГц, 397 КБ + 7.6 МБ INT8 / 13.8 МБ FP32)
  | 'double-test'; // Диагностический тест: WebRTC NS + нейросеть (не для production)

export function isNeuralMode(mode: ProcessingMode): boolean {
  return mode === 'fast-dpdfnet' || mode === 'rnnoise' || mode === 'dfn3' || mode === 'double-test';
}

export const WASM_DENOISER_CDN_PRIMARY = 'https://cdn.katana.video/carrot/denoise/v/0.0.5';
export const WASM_DENOISER_CDN_MIRROR = 'https://cdn.longpipe.dev/models/v/0.0.5';

export interface WorkletTelemetry {
  rms: number;
  peak: number;
  inFlight: number;
  queueMs: number;
  droppedInputBlocks: number;
  underrunBlocks: number;
  droppedOutputSamples: number;
  processedBlocks: number;
}

export interface PipelineSnapshot {
  micActive: boolean;
  sampleRate: number;
  mode: ProcessingMode;
  chunkMs: number;
  monitorEnabled: boolean;
  modelSummary: ModelInitSummary | null;
  modelLoading: boolean;
  modelError: string | null;
  fallbackActive: boolean;
  timing: ChunkTimingSummary | null;
  latency: LatencyEstimate | null;
  workerDropped: number;
  telemetry: WorkletTelemetry;
  processedTrackReady: boolean;
}

const DEFAULT_TELEMETRY: WorkletTelemetry = {
  rms: 0,
  peak: 0,
  inFlight: 0,
  queueMs: 0,
  droppedInputBlocks: 0,
  underrunBlocks: 0,
  droppedOutputSamples: 0,
  processedBlocks: 0,
};

const cachedWasmPromises = new Map<ExecutionBackend, Promise<ArrayBuffer>>();

async function loadWasmBinary(backend: ExecutionBackend): Promise<ArrayBuffer> {
  let promise = cachedWasmPromises.get(backend);
  if (!promise) {
    const targetUrl = backend === 'webgpu' ? asyncifyWasmUrl : wasmUrl;
    promise = fetch(new URL(targetUrl, document.baseURI)).then(async (res) => {
      if (!res.ok) throw new Error(`Не удалось загрузить WASM-рантайм (${res.status})`);
      return res.arrayBuffer();
    });
    cachedWasmPromises.set(backend, promise);
  }
  const buf = await promise;
  return buf.slice(0);
}

/** Простой локальный кэш загруженных моделей в IndexedDB (аналогично src/math/local-model.ts). */
async function openModelDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('abax-audio-lab-models', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('models');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getCachedModel(key: string): Promise<ArrayBuffer | undefined> {
  try {
    const db = await openModelDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('models', 'readonly');
      const req = tx.objectStore('models').get(key);
      tx.oncomplete = () => resolve(req.result as ArrayBuffer | undefined);
      tx.onerror = () => reject(req.error ?? tx.error);
    });
  } catch {
    return undefined;
  }
}

export async function putCachedModel(key: string, bytes: ArrayBuffer): Promise<void> {
  try {
    const db = await openModelDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('models', 'readwrite');
      tx.objectStore('models').put(bytes, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Кэширование опционально, ошибка квоты не должна ломать работу стенда
  }
}

export class AudioLabPipeline {
  private ctx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private destinationNode: MediaStreamAudioDestinationNode | null = null;
  private monitorGain: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private worker: Worker | null = null;
  private workerKind: 'wasm' | 'webgpu' | 'wasm-denoiser' | null = null;
  private offlineReqId = 0;
  private pendingOffline = new Map<
    number,
    {
      resolve: (val: { samples: Float32Array; sampleRate: number; timing: ChunkTimingSummary; totalMs: number }) => void;
      reject: (err: Error) => void;
    }
  >();

  private state: PipelineSnapshot = {
    micActive: false,
    sampleRate: 48000,
    mode: 'raw',
    chunkMs: 20,
    monitorEnabled: false,
    modelSummary: null,
    modelLoading: false,
    modelError: null,
    fallbackActive: false,
    timing: null,
    latency: null,
    workerDropped: 0,
    telemetry: { ...DEFAULT_TELEMETRY },
    processedTrackReady: false,
  };

  private listeners = new Set<(snap: PipelineSnapshot) => void>();

  subscribe(fn: (snap: PipelineSnapshot) => void): () => void {
    this.listeners.add(fn);
    fn(this.snapshot());
    return () => this.listeners.delete(fn);
  }

  snapshot(): PipelineSnapshot {
    return { ...this.state, telemetry: { ...this.state.telemetry } };
  }

  /** Возвращает обработанный MediaStreamTrack (или стандартный при fallback) для передачи в WebRTC / LiveKit. */
  getProcessedAudioTrack(): MediaStreamTrack | null {
    if (this.state.fallbackActive && this.micStream) {
      return this.micStream.getAudioTracks()[0] ?? null;
    }
    return this.destinationNode?.stream.getAudioTracks()[0] ?? null;
  }

  private publish(patch: Partial<PipelineSnapshot>): void {
    this.state = { ...this.state, ...patch };
    const snap = this.snapshot();
    for (const fn of this.listeners) fn(snap);
  }

  private async ensureWorker(kind: 'wasm' | 'webgpu' | 'wasm-denoiser' = 'wasm'): Promise<Worker> {
    if (this.worker && this.workerKind === kind) return this.worker;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
      this.workerKind = null;
    }
    const WorkerCtor =
      kind === 'webgpu'
        ? (await import('./webgpu.worker?worker&inline')).default
        : kind === 'wasm-denoiser'
          ? (await import('./wasm-denoiser.worker?worker&inline')).default
          : (await import('./inference.worker?worker&inline')).default;
    const w = new WorkerCtor({ name: `abax-audio-ns-${kind}` });
    w.onmessage = (event: MessageEvent<WorkerEvent>) => this.onWorkerEvent(event.data);
    w.onerror = (ev) => {
      this.triggerFallback(`Сбой Worker: ${ev.message || 'неизвестная ошибка'}`);
    };
    this.worker = w;
    this.workerKind = kind;
    this.bridgeWorkletToWorker();
    return w;
  }

  private bridgeWorkletToWorker(): void {
    if (!this.workletNode || !this.worker) return;
    const channel = new MessageChannel();
    this.workletNode.port.postMessage({ type: 'attach-worker' }, [channel.port1]);
    this.worker.postMessage({ type: 'attach-worklet' } satisfies WorkerCommand, [channel.port2]);
  }

  private onWorkerEvent(ev: WorkerEvent): void {
    switch (ev.type) {
      case 'ready':
        this.publish({
          modelLoading: false,
          modelError: null,
          fallbackActive: false,
          modelSummary: ev.summary,
          latency: ev.latency,
          chunkMs: ev.summary.fixedT ? ev.summary.fixedT * 10 : this.state.chunkMs,
        });
        this.syncWorkletConfig();
        break;
      case 'init-error':
        this.triggerFallback(ev.message);
        break;
      case 'runtime-error':
        this.triggerFallback(`Ошибка инференса: ${ev.message}`);
        break;
      case 'stats':
        this.publish({
          timing: ev.timing,
          latency: ev.latency,
          workerDropped: ev.workerDropped,
        });
        break;
      case 'offline-result': {
        const pending = this.pendingOffline.get(ev.requestId);
        if (pending) {
          this.pendingOffline.delete(ev.requestId);
          pending.resolve({
            samples: ev.samples,
            sampleRate: ev.sampleRate,
            timing: ev.timing,
            totalMs: ev.totalMs,
          });
        }
        break;
      }
      case 'offline-error': {
        const pending = this.pendingOffline.get(ev.requestId);
        if (pending) {
          this.pendingOffline.delete(ev.requestId);
          pending.reject(new Error(ev.message));
        }
        break;
      }
    }
  }

  /** Безопасный откат на стандартный поток (bypass) при недоступности или сбое модели. */
  private triggerFallback(reason: string): void {
    this.publish({
      modelLoading: false,
      modelError: reason,
      fallbackActive: true,
    });
    this.workletNode?.port.postMessage({ type: 'config', mode: 'bypass' });
  }

  private async initSingleBackend(
    modelBuffer: ArrayBuffer,
    backend: ExecutionBackend,
    chunkMs: number,
    numThreads: number,
  ): Promise<ModelInitSummary> {
    const [worker, wasmBinary] = await Promise.all([this.ensureWorker(backend), loadWasmBinary(backend)]);
    const sr = this.ctx?.sampleRate ?? 48000;
    const chunkFrames = Math.max(1, Math.round(chunkMs / 10));

    return new Promise<ModelInitSummary>((resolve, reject) => {
      const timer = setTimeout(() => {
        prevUnsub();
        worker.terminate();
        if (this.worker === worker) {
          this.worker = null;
          this.workerKind = null;
        }
        reject(new Error(`Таймаут инициализации бэкенда ${backend} (15 с)`));
      }, 15_000);
      const prevUnsub = this.subscribe((snap) => {
        if (!snap.modelLoading) {
          clearTimeout(timer);
          prevUnsub();
          if (snap.modelSummary && !snap.modelError) resolve(snap.modelSummary);
          else reject(new Error(snap.modelError || 'Не удалось инициализировать модель'));
        }
      });
      const copy = modelBuffer.slice(0);
      const cmd: WorkerCommand = {
        type: 'init',
        modelBuffer: copy,
        wasmBinary,
        deviceSampleRate: sr,
        chunkFrames,
        backend,
        numThreads,
      };
      worker.postMessage(cmd, [copy, wasmBinary]);
    });
  }

  /** Инициализация лёгкого WASM-шумоподавителя (RNNoise WASM или DeepFilterNet3 WASM) в отдельном Worker без ORT. */
  async loadWasmDenoiserFromBuffers(
    kind: 'rnnoise' | 'dfn3-int8' | 'dfn3-fp32',
    wasmBuffer: ArrayBuffer,
    weightsBuffer?: ArrayBuffer | null,
  ): Promise<ModelInitSummary> {
    this.publish({ modelLoading: true, modelError: null, fallbackActive: false });
    const worker = await this.ensureWorker('wasm-denoiser');
    const sr = this.ctx?.sampleRate ?? 48000;

    return new Promise<ModelInitSummary>((resolve, reject) => {
      const timer = setTimeout(() => {
        prevUnsub();
        worker.terminate();
        if (this.worker === worker) {
          this.worker = null;
          this.workerKind = null;
        }
        const msg = `Таймаут инициализации ${kind} (15 с)`;
        this.triggerFallback(msg);
        reject(new Error(msg));
      }, 15_000);

      const prevUnsub = this.subscribe((snap) => {
        if (!snap.modelLoading) {
          clearTimeout(timer);
          prevUnsub();
          if (snap.modelSummary && !snap.modelError) resolve(snap.modelSummary);
          else reject(new Error(snap.modelError || `Не удалось инициализировать ${kind}`));
        }
      });

      const wasmCopy = wasmBuffer.slice(0);
      const weightsCopy = weightsBuffer ? weightsBuffer.slice(0) : null;
      const transfer: Transferable[] = [wasmCopy];
      if (weightsCopy) transfer.push(weightsCopy);

      const cmd: WorkerCommand = {
        type: 'init-wasm-denoiser',
        kind,
        wasmBuffer: wasmCopy,
        weightsBuffer: weightsCopy,
        deviceSampleRate: sr,
      };
      worker.postMessage(cmd, transfer);
    });
  }

  /** Скачивание с кэшированием в IndexedDB и запуск RNNoise WASM или DeepFilterNet3 WASM. */
  async loadWasmDenoiserFromCdn(
    kind: 'rnnoise' | 'dfn3-int8' | 'dfn3-fp32',
    baseUrl = WASM_DENOISER_CDN_PRIMARY,
  ): Promise<ModelInitSummary> {
    this.publish({ modelLoading: true, modelError: null, fallbackActive: false });

    const fetchCached = async (filename: string): Promise<ArrayBuffer> => {
      const key = `wasm-asset:${filename}`;
      const cached = await getCachedModel(key);
      if (cached) return cached;
      const urls = [
        `${baseUrl.replace(/\/$/, '')}/${filename}`,
        `${WASM_DENOISER_CDN_MIRROR}/${filename}`,
      ];
      let lastErr = '';
      for (const u of urls) {
        try {
          const resp = await fetch(u);
          if (!resp.ok) {
            lastErr = `HTTP ${resp.status} (${u})`;
            continue;
          }
          const bytes = await resp.arrayBuffer();
          await putCachedModel(key, bytes);
          return bytes;
        } catch (err) {
          lastErr = err instanceof Error ? err.message : String(err);
        }
      }
      throw new Error(`Не удалось загрузить ${filename}: ${lastErr}`);
    };

    try {
      if (kind === 'rnnoise') {
        const wasmBytes = await fetchCached('rnnoise.wasm');
        return await this.loadWasmDenoiserFromBuffers('rnnoise', wasmBytes, null);
      }
      const weightsName = kind === 'dfn3-int8' ? 'dfn_weights_int8.pack' : 'dfn_weights.pack';
      const [wasmBytes, weightsBytes] = await Promise.all([fetchCached('dfn.wasm'), fetchCached(weightsName)]);
      return await this.loadWasmDenoiserFromBuffers(kind, wasmBytes, weightsBytes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.triggerFallback(msg);
      throw err;
    }
  }

  /** Ленивая инициализация модели ONNX из ArrayBuffer в Dedicated Worker (с автооткатом WebGPU -> WASM). */
  async loadModelFromBuffer(
    modelBuffer: ArrayBuffer,
    options: { backend: ExecutionBackend; chunkMs: number; numThreads?: number },
  ): Promise<ModelInitSummary> {
    const threads = options.numThreads ?? 1;
    this.publish({ modelLoading: true, modelError: null, fallbackActive: false });
    if (options.backend === 'webgpu') {
      const hasGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
      if (hasGpu) {
        try {
          return await this.initSingleBackend(modelBuffer, 'webgpu', options.chunkMs, threads);
        } catch (gpuErr) {
          const reason = gpuErr instanceof Error ? gpuErr.message : String(gpuErr);
          this.publish({ modelLoading: true, modelError: null, fallbackActive: false });
          const summary = await this.initSingleBackend(modelBuffer, 'wasm', options.chunkMs, threads);
          const withReason: ModelInitSummary = {
            ...summary,
            backendRequested: 'webgpu',
            fallbackReason: `WebGPU откат на WASM: ${reason}`,
          };
          this.publish({ modelSummary: withReason });
          return withReason;
        }
      }
      const summary = await this.initSingleBackend(modelBuffer, 'wasm', options.chunkMs, threads);
      const withReason: ModelInitSummary = {
        ...summary,
        backendRequested: 'webgpu',
        fallbackReason: 'WebGPU API (navigator.gpu) недоступен в браузере',
      };
      this.publish({ modelSummary: withReason });
      return withReason;
    }

    try {
      return await this.initSingleBackend(modelBuffer, 'wasm', options.chunkMs, threads);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.triggerFallback(msg);
      throw err;
    }
  }

  /** Загрузка модели по URL (с локального стенда или HuggingFace) с локальным кэшированием в IndexedDB. */
  async loadModelFromUrl(
    url: string,
    cacheKey: string,
    options: { backend: ExecutionBackend; chunkMs: number; numThreads?: number },
  ): Promise<ModelInitSummary> {
    this.publish({ modelLoading: true, modelError: null });
    let bytes = await getCachedModel(cacheKey);
    if (!bytes) {
      const resp = await fetch(url);
      if (!resp.ok) {
        const err = `Не удалось скачать модель (${resp.status}): ${url}`;
        this.triggerFallback(err);
        throw new Error(err);
      }
      bytes = await resp.arrayBuffer();
      await putCachedModel(cacheKey, bytes);
    }
    return this.loadModelFromBuffer(bytes, options);
  }

  /** Запуск захвата микрофона строго по явному действию пользователя. */
  async startMicrophone(deviceId: string | undefined, mode: ProcessingMode): Promise<void> {
    await this.stopMicrophone();

    // Исключаем бессмысленное двойное шумоподавление в штатном нейросетевом режиме
    const useWebRtcNs = mode === 'webrtc' || mode === 'double-test';
    const audioConstraints: MediaTrackConstraints = {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      channelCount: 1,
      echoCancellation: true,
      autoGainControl: mode === 'webrtc' || mode === 'double-test',
      noiseSuppression: useWebRtcNs,
    };

    const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
    this.micStream = stream;

    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    } catch {
      ctx = new AudioContext({ latencyHint: 'interactive' });
    }
    this.ctx = ctx;
    if (ctx.state === 'suspended') await ctx.resume();

    // AudioWorklet грузится с того же origin ('self') без blob: для соблюдения строгой CSP
    const workletUrl = new URL(denoiserWorkletUrl, document.baseURI);
    await ctx.audioWorklet.addModule(workletUrl.href);

    const source = ctx.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(ctx, 'abax-neural-denoiser', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: { chunkMs: this.state.chunkMs },
    });

    const destination = ctx.createMediaStreamDestination();

    // Тракт мониторинга с защитой от акустической обратной связи: выключен по умолчанию + лимитер
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.1;

    const monitorGain = ctx.createGain();
    monitorGain.gain.value = this.state.monitorEnabled ? 0.65 : 0;

    source.connect(worklet);
    worklet.connect(destination);
    worklet.connect(limiter);
    limiter.connect(monitorGain);
    monitorGain.connect(ctx.destination);

    this.sourceNode = source;
    this.workletNode = worklet;
    this.destinationNode = destination;
    this.limiterNode = limiter;
    this.monitorGain = monitorGain;

    worklet.port.onmessage = (event: MessageEvent<{ type: string } & WorkletTelemetry>) => {
      if (event.data?.type === 'telemetry') {
        this.publish({
          telemetry: {
            rms: event.data.rms,
            peak: event.data.peak,
            inFlight: event.data.inFlight,
            queueMs: event.data.queueMs,
            droppedInputBlocks: event.data.droppedInputBlocks,
            underrunBlocks: event.data.underrunBlocks,
            droppedOutputSamples: event.data.droppedOutputSamples,
            processedBlocks: event.data.processedBlocks,
          },
        });
      }
    };

    // Прямой канал AudioWorklet <-> Dedicated Worker (минуя main thread)
    const defaultWorkerKind = mode === 'rnnoise' || mode === 'dfn3' ? 'wasm-denoiser' : 'wasm';
    await this.ensureWorker(this.workerKind ?? defaultWorkerKind);
    this.bridgeWorkletToWorker();

    this.publish({
      micActive: true,
      sampleRate: ctx.sampleRate,
      mode,
      processedTrackReady: true,
    });
    this.syncWorkletConfig();
  }

  async stopMicrophone(): Promise<void> {
    this.workletNode?.port.postMessage({ type: 'reset' });
    this.sourceNode?.disconnect();
    this.workletNode?.disconnect();
    this.limiterNode?.disconnect();
    this.monitorGain?.disconnect();
    this.sourceNode = null;
    this.workletNode = null;
    this.limiterNode = null;
    this.monitorGain = null;
    this.destinationNode = null;

    if (this.micStream) {
      for (const track of this.micStream.getTracks()) track.stop();
      this.micStream = null;
    }
    if (this.ctx) {
      await this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.publish({
      micActive: false,
      processedTrackReady: false,
      telemetry: { ...DEFAULT_TELEMETRY },
    });
  }

  /** Переключает режим обработки. При смене флага WebRTC NS перезапускает трек микрофона, если он активен. */
  async setMode(mode: ProcessingMode, deviceId?: string): Promise<void> {
    const prevWebRtcNs = this.state.mode === 'webrtc' || this.state.mode === 'double-test';
    const nextWebRtcNs = mode === 'webrtc' || mode === 'double-test';
    this.publish({ mode });

    if (this.state.micActive && prevWebRtcNs !== nextWebRtcNs) {
      await this.startMicrophone(deviceId, mode);
      return;
    }
    this.syncWorkletConfig();
  }

  setChunkMs(chunkMs: number): void {
    const fixedT = this.state.modelSummary?.fixedT;
    const effectiveMs = fixedT ? fixedT * 10 : chunkMs;
    this.publish({ chunkMs: effectiveMs });
    this.worker?.postMessage({
      type: 'set-chunk-frames',
      chunkFrames: Math.max(1, Math.round(effectiveMs / 10)),
    } satisfies WorkerCommand);
    this.syncWorkletConfig();
  }

  /** Включение/выключение прослушивания микрофона (защита от обратной связи). */
  setMonitorEnabled(enabled: boolean): void {
    this.publish({ monitorEnabled: enabled });
    if (this.monitorGain && this.ctx) {
      this.monitorGain.gain.setTargetAtTime(enabled ? 0.65 : 0, this.ctx.currentTime, 0.015);
    }
  }

  resetStats(): void {
    this.workletNode?.port.postMessage({ type: 'reset' });
    this.worker?.postMessage({ type: 'reset' } satisfies WorkerCommand);
    this.publish({
      timing: null,
      workerDropped: 0,
      telemetry: { ...DEFAULT_TELEMETRY },
    });
  }

  /** Офлайн-обработка WAV-буфера через загруженную модель в Dedicated Worker. */
  async enhanceOfflineAudio(
    samples: Float32Array,
    sampleRate: number,
    chunkMs: number,
  ): Promise<{ samples: Float32Array; sampleRate: number; timing: ChunkTimingSummary; totalMs: number }> {
    if (!this.worker || !this.state.modelSummary) {
      throw new Error('Сначала загрузите модель шумоподавления');
    }
    const requestId = ++this.offlineReqId;
    const copy = new Float32Array(samples);
    const chunkFrames = Math.max(1, Math.round(chunkMs / 10));

    return new Promise((resolve, reject) => {
      this.pendingOffline.set(requestId, { resolve, reject });
      this.worker!.postMessage(
        {
          type: 'enhance-offline',
          requestId,
          samples: copy,
          sampleRate,
          chunkFrames,
        } satisfies WorkerCommand,
        [copy.buffer],
      );
    });
  }

  /** Записывает короткий фрагмент с выхода (обработанного или исходного) для безопасного прослушивания без обратной связи. */
  async recordPreview(durationMs = 4000): Promise<Blob> {
    const stream = this.destinationNode?.stream;
    if (!stream) throw new Error('Сначала включите микрофон');
    if (typeof MediaRecorder === 'undefined') throw new Error('MediaRecorder недоступен в этом браузере');
    const recorder = new MediaRecorder(stream);
    const chunks: BlobPart[] = [];
    return new Promise((resolve, reject) => {
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onerror = () => reject(new Error('Ошибка записи фрагмента'));
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
      recorder.start();
      setTimeout(() => {
        if (recorder.state !== 'inactive') recorder.stop();
      }, durationMs);
    });
  }

  private syncWorkletConfig(): void {
    if (!this.workletNode) return;
    const wantNeural =
      isNeuralMode(this.state.mode) &&
      Boolean(this.state.modelSummary) &&
      !this.state.fallbackActive;
    this.workletNode.port.postMessage({
      type: 'config',
      mode: wantNeural ? 'neural' : 'bypass',
      chunkMs: this.state.chunkMs,
      maxInFlight: 2,
    });
  }

  async dispose(): Promise<void> {
    await this.stopMicrophone();
    this.worker?.terminate();
    this.worker = null;
  }
}
