/**
 * Ядро Dedicated Web Worker для локального шумоподавления Fast-DPDFNet / DPDFNet.
 * Используется отдельно для WASM-воркера (14.8 МБ ort-wasm-simd-threaded.wasm) и
 * WebGPU-воркера (29.5 МБ ort-wasm-simd-threaded.jsep.wasm), чтобы не вызывать
 * code-splitting внутри ?worker&inline и не грузить jsep.wasm в штатном WASM-режиме.
 */

import { DpdfNetStreamingEngine, type TensorData, type TensorSession } from './dpdfnet-core';
import { parseDpdfNetMetadata } from './onnx-meta';
import { RollingChunkStats } from './stats';
import type { ExecutionBackend, ModelInitSummary, WorkerCommand, WorkerEvent } from './worker-protocol';

export type OrtLikeModule = {
  env: { wasm: { numThreads?: number; wasmBinary?: ArrayBuffer; proxy?: boolean } };
  InferenceSession: {
    create(buffer: Uint8Array, options?: Record<string, unknown>): Promise<OrtSessionLike>;
  };
  Tensor: new (type: 'float32', data: Float32Array, dims: readonly number[]) => OrtTensorLike;
};

type OrtTensorLike = { data: Float32Array; dims: readonly number[] };
type OrtSessionLike = {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, OrtTensorLike>): Promise<Record<string, OrtTensorLike>>;
  release?(): Promise<void>;
};

export function attachInferenceWorker(ort: OrtLikeModule, fixedBackend: ExecutionBackend): void {
  let engine: DpdfNetStreamingEngine | null = null;
  let rawSession: OrtSessionLike | null = null;
  let workletPort: MessagePort | null = null;
  let currentChunkFrames = 2;
  let deviceSampleRate = 48000;
  let processing = false;
  let pendingChunk: { seq: number; samples: Float32Array } | null = null;
  let workerDropped = 0;
  let lastStatsPush = 0;

  const stats = new RollingChunkStats(512);

  const emit = (event: WorkerEvent, transfer?: Transferable[]) => {
    if (transfer && transfer.length > 0) {
      (self as unknown as Worker).postMessage(event, transfer);
    } else {
      (self as unknown as Worker).postMessage(event);
    }
  };

  let initializing = false;
  self.addEventListener('unhandledrejection', (ev) => {
    const reason = ev.reason instanceof Error ? ev.reason.message : String(ev.reason);
    if (initializing) {
      initializing = false;
      emit({ type: 'init-error', message: `Сбой инициализации (${fixedBackend}): ${reason}` });
    } else {
      emit({ type: 'runtime-error', message: reason });
    }
  });

  const wrapOrtSession = (session: OrtSessionLike): TensorSession => ({
    inputNames: session.inputNames,
    outputNames: session.outputNames,
    async run(feeds: Record<string, TensorData>): Promise<Record<string, TensorData>> {
      const ortFeeds: Record<string, OrtTensorLike> = {};
      for (const [key, val] of Object.entries(feeds)) {
        ortFeeds[key] = new ort.Tensor('float32', val.data, val.dims);
      }
      const res = await session.run(ortFeeds);
      const out: Record<string, TensorData> = {};
      for (const [key, val] of Object.entries(res)) {
        const data = val.data instanceof Float32Array ? val.data : new Float32Array(val.data);
        out[key] = { data, dims: val.dims };
      }
      return out;
    },
  });

  const handleInit = async (cmd: Extract<WorkerCommand, { type: 'init' }>) => {
    initializing = true;
    const t0 = performance.now();
    try {
      if (rawSession?.release) {
        await rawSession.release().catch(() => {});
      }
      rawSession = null;
      engine = null;
      stats.reset();
      workerDropped = 0;

      const modelBytes = new Uint8Array(cmd.modelBuffer);
      const meta = parseDpdfNetMetadata(modelBytes);
      deviceSampleRate = cmd.deviceSampleRate;
      currentChunkFrames = meta.fixedT ?? Math.max(1, cmd.chunkFrames);

      const safeThreads = self.crossOriginIsolated ? Math.max(1, cmd.numThreads) : 1;
      ort.env.wasm.numThreads = safeThreads;
      ort.env.wasm.wasmBinary = cmd.wasmBinary.slice(0);

      const session = await ort.InferenceSession.create(modelBytes, {
        executionProviders: [fixedBackend],
        graphOptimizationLevel: 'all',
      });
      rawSession = session;
      engine = new DpdfNetStreamingEngine(wrapOrtSession(session), meta, deviceSampleRate);

      // Прогрев одного чанка для исключения JIT-скачка из первых боевых замеров
      const warmupSamples = Math.round((deviceSampleRate * (currentChunkFrames * 10)) / 1000);
      await engine.processDeviceChunk(new Float32Array(warmupSamples), currentChunkFrames);
      engine.reset();

      const initMs = performance.now() - t0;
      const summary: ModelInitSummary = {
        format: meta.format,
        profile: meta.profile,
        sampleRate: meta.sampleRate,
        fixedT: meta.fixedT,
        stateSize: meta.stateSize,
        modelBytes: modelBytes.byteLength,
        initMs,
        backendRequested: cmd.backend,
        backendActive: fixedBackend,
      };
      initializing = false;
      emit({ type: 'ready', summary, latency: engine.estimateLatency(currentChunkFrames) });
    } catch (err) {
      initializing = false;
      const message = err instanceof Error ? err.message : String(err);
      emit({ type: 'init-error', message });
    }
  };

  const drainAudioQueue = async () => {
    if (processing || !engine || !workletPort) return;
    processing = true;
    try {
      while (pendingChunk && engine) {
        const item = pendingChunk;
        pendingChunk = null;
        const t0 = performance.now();
        const enhanced = await engine.processDeviceChunk(item.samples, currentChunkFrames);
        const dt = performance.now() - t0;
        stats.record(dt);

        const copy = new Float32Array(enhanced);
        workletPort.postMessage({ type: 'audio-out', seq: item.seq, samples: copy }, [copy.buffer]);

        const now = performance.now();
        if (now - lastStatsPush >= 200) {
          lastStatsPush = now;
          const chunkMs = (item.samples.length / deviceSampleRate) * 1000;
          emit({
            type: 'stats',
            timing: stats.summarize(chunkMs),
            latency: engine.estimateLatency(currentChunkFrames),
            workerDropped,
            chunkFrames: currentChunkFrames,
          });
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      emit({ type: 'runtime-error', message });
    } finally {
      processing = false;
    }
  };

  const attachWorkletPort = (port: MessagePort) => {
    if (workletPort) workletPort.onmessage = null;
    workletPort = port;
    workletPort.onmessage = (event: MessageEvent<{ type: string; seq: number; samples: Float32Array }>) => {
      const msg = event.data;
      if (!msg || msg.type !== 'audio-in') return;
      if (pendingChunk) workerDropped++;
      pendingChunk = { seq: msg.seq, samples: msg.samples };
      void drainAudioQueue();
    };
  };

  const handleOfflineEnhance = async (cmd: Extract<WorkerCommand, { type: 'enhance-offline' }>) => {
    if (!engine) {
      emit({ type: 'offline-error', requestId: cmd.requestId, message: 'Модель не инициализирована' });
      return;
    }
    try {
      const effectiveT = engine.meta.fixedT ?? Math.max(1, cmd.chunkFrames);
      const { output, inferenceMs, totalMs } = await engine.enhanceOffline(cmd.samples, cmd.sampleRate, effectiveT);
      const localStats = new RollingChunkStats(Math.max(512, inferenceMs.length));
      for (const ms of inferenceMs) localStats.record(ms);
      const chunkMs = engine.meta.format === 'seq_bt_v1' ? effectiveT * 10 : 10;
      const timing = localStats.summarize(chunkMs);
      emit(
        {
          type: 'offline-result',
          requestId: cmd.requestId,
          samples: output,
          sampleRate: cmd.sampleRate,
          timing,
          totalMs,
        },
        [output.buffer],
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      emit({ type: 'offline-error', requestId: cmd.requestId, message });
    }
  };

  self.onmessage = (event: MessageEvent<WorkerCommand>) => {
    const cmd = event.data;
    if (!cmd || typeof cmd !== 'object') return;
    switch (cmd.type) {
      case 'init':
        void handleInit(cmd);
        break;
      case 'attach-worklet':
        if (event.ports && event.ports[0]) attachWorkletPort(event.ports[0]);
        break;
      case 'set-chunk-frames':
        currentChunkFrames = engine?.meta.fixedT ?? Math.max(1, cmd.chunkFrames);
        stats.reset();
        break;
      case 'reset':
        pendingChunk = null;
        workerDropped = 0;
        stats.reset();
        engine?.reset();
        break;
      case 'enhance-offline':
        void handleOfflineEnhance(cmd);
        break;
    }
  };
}
