/**
 * Адаптер локальных WASM/ONNX шумоподавителей стенда `/labs/audio` под контракты
 * `AudioTrackProcessor` и `ExternalDenoiserSpec` из PR #71 (`src/calls/audio-pipeline.ts`).
 *
 * Файл полностью изолирован от `src/calls/` и не изменяет реализацию базовых звонков.
 * После слияния PR #71 структурно совместимые типы можно заменить прямым импортом из `../calls/audio-pipeline`.
 */

import denoiserWorkletUrl from './denoiser-worklet.js?url';
import {
  WASM_DENOISER_CDN_MIRROR,
  WASM_DENOISER_CDN_PRIMARY,
  getCachedModel,
  putCachedModel,
} from './audio-pipeline';
import type { WorkerCommand, WorkerEvent } from './worker-protocol';

/** Структурно совместимо с `AudioProcessorContext` из PR #71 (`src/calls/audio-pipeline.ts`). */
export interface CallsAudioProcessorContext {
  ensureAudioContext(): AudioContext;
  onRuntimeError(err: unknown): void;
}

/** Структурно совместимо с `AudioProcessorHandle` из PR #71 (`src/calls/audio-pipeline.ts`). */
export interface CallsAudioProcessorHandle {
  readonly id: string;
  readonly track: MediaStreamTrack;
  dispose(): void;
}

/** Структурно совместимо с `AudioTrackProcessor` из PR #71 (`src/calls/audio-pipeline.ts`). */
export interface CallsAudioTrackProcessor {
  readonly id: string;
  readonly label: string;
  create(sourceTrack: MediaStreamTrack, ctx: CallsAudioProcessorContext): Promise<CallsAudioProcessorHandle>;
}

/** Структурно совместимо с `ExternalDenoiserSpec` из PR #71 (`src/calls/audio-pipeline.ts`). */
export interface CallsExternalDenoiserSpec {
  id: string;
  label: string;
  workletModuleUrl: string;
  workerModuleUrl?: string;
  wasmOrOnnxBaseUrl?: string;
  loader: () => Promise<CallsAudioTrackProcessor>;
}

export type WasmAdapterKind = 'rnnoise' | 'dfn3-int8' | 'dfn3-fp32';

export interface WasmDenoiserAdapterOptions {
  kind: WasmAdapterKind;
  id?: string;
  label?: string;
  /** Базовый URL локальных ресурсов или CDN (по умолчанию кэшируется в IndexedDB). */
  assetBaseUrl?: string;
  /** Опциональная передача уже загруженных байтов (например, из Electron `userData` / «Локальные ресурсы»). */
  loadAssets?: () => Promise<{ wasmBuffer: ArrayBuffer; weightsBuffer?: ArrayBuffer | null }>;
  /** Таймаут инициализации Worker (по умолчанию 15 с). */
  initTimeoutMs?: number;
}

async function fetchCachedWasmAsset(filename: string, baseUrl: string): Promise<ArrayBuffer> {
  const key = `wasm-asset:${filename}`;
  const cached = await getCachedModel(key);
  if (cached) return cached;

  const urls = [`${baseUrl.replace(/\/$/, '')}/${filename}`, `${WASM_DENOISER_CDN_MIRROR}/${filename}`];
  let lastErr = '';
  for (const url of urls) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) {
        lastErr = `HTTP ${resp.status}`;
        continue;
      }
      const bytes = await resp.arrayBuffer();
      await putCachedModel(key, bytes);
      return bytes;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(`Не удалось загрузить ресурс шумоподавления ${filename}: ${lastErr}`);
}

const DEFAULT_META: Record<WasmAdapterKind, { id: string; label: string }> = {
  rnnoise: { id: 'rnnoise-wasm', label: 'RNNoise WASM (48 кГц, 132 КБ)' },
  'dfn3-int8': { id: 'dfn3-int8-wasm', label: 'DeepFilterNet3 INT8 WASM (48 кГц)' },
  'dfn3-fp32': { id: 'dfn3-fp32-wasm', label: 'DeepFilterNet3 FP32 WASM (48 кГц)' },
};

/**
 * Создаёт экземпляр `AudioTrackProcessor` для подключения в `AudioPipelineManager.register(...)` из PR #71.
 *
 * Гарантии:
 * - Отключает браузерный `noiseSuppression` на `sourceTrack` (исключая двойное шумоподавление),
 *   сохраняя `echoCancellation`.
 * - Не выполняет инференс на main thread и синхронно в AudioWorklet (прямой `MessagePort` <-> Worker).
 * - При любом асинхронном сбое Worker вызывает `ctx.onRuntimeError(err)`, что в PR #71 автоматически
 *   переключает звонок обратно на `STANDARD_PROCESSOR` без разрыва соединения.
 */
export function createWasmAudioTrackProcessor(options: WasmDenoiserAdapterOptions): CallsAudioTrackProcessor {
  const defaults = DEFAULT_META[options.kind];
  const id = options.id ?? defaults.id;
  const label = options.label ?? defaults.label;
  const baseUrl = options.assetBaseUrl ?? WASM_DENOISER_CDN_PRIMARY;
  const initTimeoutMs = options.initTimeoutMs ?? 15_000;

  return {
    id,
    label,
    async create(sourceTrack: MediaStreamTrack, ctx: CallsAudioProcessorContext): Promise<CallsAudioProcessorHandle> {
      const audioCtx = ctx.ensureAudioContext();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }

      // Исключаем двойное шумоподавление, сохраняя эхоподавление (если браузер поддерживает applyConstraints)
      if (typeof sourceTrack.applyConstraints === 'function') {
        await sourceTrack.applyConstraints({ noiseSuppression: false }).catch(() => {});
      }

      const assets = options.loadAssets
        ? await options.loadAssets()
        : options.kind === 'rnnoise'
          ? { wasmBuffer: await fetchCachedWasmAsset('rnnoise.wasm', baseUrl), weightsBuffer: null }
          : {
              wasmBuffer: await fetchCachedWasmAsset('dfn.wasm', baseUrl),
              weightsBuffer: await fetchCachedWasmAsset(
                options.kind === 'dfn3-int8' ? 'dfn_weights_int8.pack' : 'dfn_weights.pack',
                baseUrl,
              ),
            };

      const workletHref = new URL(denoiserWorkletUrl, document.baseURI).href;
      await audioCtx.audioWorklet.addModule(workletHref);

      const WorkerCtor = (await import('./wasm-denoiser.worker?worker&inline')).default;
      const worker = new WorkerCtor({ name: `abax-calls-${id}` });

      let disposed = false;
      const failAsync = (err: unknown) => {
        if (disposed) return;
        ctx.onRuntimeError(err);
      };

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          worker.terminate();
          reject(new Error(`Таймаут инициализации ${label} (${initTimeoutMs} мс)`));
        }, initTimeoutMs);

        worker.onerror = (ev) => {
          clearTimeout(timer);
          reject(new Error(ev.message || `Сбой Worker ${label}`));
        };
        worker.onmessage = (event: MessageEvent<WorkerEvent>) => {
          const msg = event.data;
          if (msg.type === 'ready') {
            clearTimeout(timer);
            resolve();
          } else if (msg.type === 'init-error') {
            clearTimeout(timer);
            reject(new Error(msg.message));
          }
        };

        const wasmCopy = assets.wasmBuffer.slice(0);
        const weightsCopy = assets.weightsBuffer ? assets.weightsBuffer.slice(0) : null;
        const transfer: Transferable[] = [wasmCopy];
        if (weightsCopy) transfer.push(weightsCopy);

        worker.postMessage(
          {
            type: 'init-wasm-denoiser',
            kind: options.kind,
            wasmBuffer: wasmCopy,
            weightsBuffer: weightsCopy,
            deviceSampleRate: audioCtx.sampleRate,
          } satisfies WorkerCommand,
          transfer,
        );
      });

      worker.onerror = (ev) => failAsync(new Error(ev.message || `Сбой Worker ${label}`));
      worker.onmessage = (event: MessageEvent<WorkerEvent>) => {
        if (event.data?.type === 'runtime-error') {
          failAsync(new Error(event.data.message));
        }
      };

      const source = audioCtx.createMediaStreamSource(new MediaStream([sourceTrack]));
      const worklet = new AudioWorkletNode(audioCtx, 'abax-neural-denoiser', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: { chunkMs: 10 },
      });
      const destination = audioCtx.createMediaStreamDestination();

      const channel = new MessageChannel();
      worklet.port.postMessage({ type: 'attach-worker' }, [channel.port1]);
      worker.postMessage({ type: 'attach-worklet' } satisfies WorkerCommand, [channel.port2]);
      worklet.port.postMessage({ type: 'config', mode: 'neural', chunkMs: 10, maxInFlight: 2 });

      source.connect(worklet);
      worklet.connect(destination);

      const processedTrack = destination.stream.getAudioTracks()[0];
      if (!processedTrack) {
        source.disconnect();
        worklet.disconnect();
        worker.terminate();
        throw new Error(`AudioDestination не создал обработанный аудиотрек (${label})`);
      }
      processedTrack.enabled = sourceTrack.enabled;

      return {
        id,
        track: processedTrack,
        dispose() {
          if (disposed) return;
          disposed = true;
          try {
            worklet.port.postMessage({ type: 'reset' });
          } catch {
            /* уже закрыто */
          }
          try {
            source.disconnect();
          } catch {
            /* уже отключено */
          }
          try {
            worklet.disconnect();
          } catch {
            /* уже отключено */
          }
          try {
            processedTrack.stop();
          } catch {
            /* уже остановлено */
          }
          worker.terminate();
        },
      };
    },
  };
}

/**
 * Ленивое описание `ExternalDenoiserSpec` (PR #71) для подключения без включения WASM/весов в основной бандл.
 */
export function createExternalDenoiserSpec(options: WasmDenoiserAdapterOptions): CallsExternalDenoiserSpec {
  const defaults = DEFAULT_META[options.kind];
  const baseUrl = options.assetBaseUrl ?? WASM_DENOISER_CDN_PRIMARY;
  return {
    id: options.id ?? defaults.id,
    label: options.label ?? defaults.label,
    workletModuleUrl: denoiserWorkletUrl,
    wasmOrOnnxBaseUrl: baseUrl,
    async loader() {
      return createWasmAudioTrackProcessor(options);
    },
  };
}

export const RNNOISE_DENOISER_SPEC: CallsExternalDenoiserSpec = createExternalDenoiserSpec({
  kind: 'rnnoise',
});

export const DEEPFILTERNET3_INT8_DENOISER_SPEC: CallsExternalDenoiserSpec = createExternalDenoiserSpec({
  kind: 'dfn3-int8',
});
