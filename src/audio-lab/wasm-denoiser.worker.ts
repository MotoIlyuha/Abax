/**
 * Облегчённый Dedicated Worker для локальных WASM-шумоподавителей (RNNoise WASM, DeepFilterNet3 WASM).
 * Не импортирует onnxruntime-web, поэтому не требует 14.85 МБ ort-wasm-simd-threaded.wasm.
 */

import { RollingChunkStats } from './stats';
import { DeepFilterNet3WasmEngine, RnnoiseWasmEngine } from './wasm-denoisers';
import type { ModelInitSummary, WorkerCommand, WorkerEvent } from './worker-protocol';

type AnyWasmEngine = RnnoiseWasmEngine | DeepFilterNet3WasmEngine;

let engine: AnyWasmEngine | null = null;
let workletPort: MessagePort | null = null;
let deviceSampleRate = 48000;
let processing = false;
let pendingChunk: { seq: number; samples: Float32Array } | null = null;
let workerDropped = 0;
let lastStatsPush = 0;
let initializing = false;

const stats = new RollingChunkStats(512);

const emit = (event: WorkerEvent, transfer?: Transferable[]) => {
  if (transfer && transfer.length > 0) {
    (self as unknown as Worker).postMessage(event, transfer);
  } else {
    (self as unknown as Worker).postMessage(event);
  }
};

self.addEventListener('unhandledrejection', (ev) => {
  const reason = ev.reason instanceof Error ? ev.reason.message : String(ev.reason);
  if (initializing) {
    initializing = false;
    emit({ type: 'init-error', message: `Сбой инициализации WASM: ${reason}` });
  } else {
    emit({ type: 'runtime-error', message: reason });
  }
});

const handleInitWasm = async (cmd: Extract<WorkerCommand, { type: 'init-wasm-denoiser' }>) => {
  initializing = true;
  const t0 = performance.now();
  try {
    if (engine instanceof RnnoiseWasmEngine) {
      engine.dispose();
    }
    engine = null;
    stats.reset();
    workerDropped = 0;
    deviceSampleRate = cmd.deviceSampleRate;

    let totalBytes = cmd.wasmBuffer.byteLength;
    if (cmd.kind === 'rnnoise') {
      engine = new RnnoiseWasmEngine(cmd.wasmBuffer, deviceSampleRate);
    } else {
      if (!cmd.weightsBuffer) {
        throw new Error('Для DeepFilterNet3 WASM требуется файл весов (.pack)');
      }
      totalBytes += cmd.weightsBuffer.byteLength;
      engine = new DeepFilterNet3WasmEngine(
        cmd.wasmBuffer,
        cmd.weightsBuffer,
        cmd.kind === 'dfn3-int8',
        deviceSampleRate,
      );
    }

    // Прогрев одного 10 мс кадра для исключения первого JIT-скачка
    const warmupSamples = Math.round((deviceSampleRate * 10) / 1000);
    await engine.processDeviceChunk(new Float32Array(warmupSamples), 1);
    engine.reset();

    const initMs = performance.now() - t0;
    const summary: ModelInitSummary = {
      format: engine.format,
      profile: engine.profile,
      sampleRate: engine.sampleRate,
      fixedT: 1,
      stateSize: 0,
      modelBytes: totalBytes,
      initMs,
      backendRequested: 'wasm',
      backendActive: 'wasm',
    };
    initializing = false;
    emit({ type: 'ready', summary, latency: engine.estimateLatency(1) });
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
      const enhanced = await engine.processDeviceChunk(item.samples, 1);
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
          latency: engine.estimateLatency(1),
          workerDropped,
          chunkFrames: 1,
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
    emit({ type: 'offline-error', requestId: cmd.requestId, message: 'WASM-модель не инициализирована' });
    return;
  }
  try {
    const { output, inferenceMs, totalMs } = await engine.enhanceOffline(cmd.samples, cmd.sampleRate);
    const localStats = new RollingChunkStats(Math.max(512, inferenceMs.length));
    for (const ms of inferenceMs) localStats.record(ms);
    const timing = localStats.summarize(10);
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
    case 'init-wasm-denoiser':
      void handleInitWasm(cmd);
      break;
    case 'attach-worklet':
      if (event.ports && event.ports[0]) attachWorkletPort(event.ports[0]);
      break;
    case 'set-chunk-frames':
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
