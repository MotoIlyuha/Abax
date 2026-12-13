/**
 * Протокол обмена сообщениями между основным потоком стенда, Dedicated Worker и AudioWorklet.
 */

import type { LatencyEstimate } from './dpdfnet-core';
import type { ChunkTimingSummary } from './stats';

export type ExecutionBackend = 'wasm' | 'webgpu';
export type DenoiserEngineFormat = 'seq_bt_v1' | 't1_upstream' | 'rnnoise_wasm' | 'dfn3_wasm';

export interface ModelInitSummary {
  format: DenoiserEngineFormat;
  profile: string;
  sampleRate: number;
  fixedT: number | null;
  stateSize: number;
  modelBytes: number;
  initMs: number;
  backendRequested: ExecutionBackend;
  backendActive: ExecutionBackend;
  fallbackReason?: string;
}

export type WorkerCommand =
  | {
      type: 'init';
      modelBuffer: ArrayBuffer;
      wasmBinary: ArrayBuffer;
      deviceSampleRate: number;
      chunkFrames: number;
      backend: ExecutionBackend;
      numThreads: number;
    }
  | {
      type: 'init-wasm-denoiser';
      kind: 'rnnoise' | 'dfn3-int8' | 'dfn3-fp32';
      wasmBuffer: ArrayBuffer;
      weightsBuffer?: ArrayBuffer | null;
      deviceSampleRate: number;
    }
  | { type: 'attach-worklet' }
  | { type: 'set-chunk-frames'; chunkFrames: number }
  | { type: 'reset' }
  | {
      type: 'enhance-offline';
      requestId: number;
      samples: Float32Array;
      sampleRate: number;
      chunkFrames: number;
    };

export type WorkerEvent =
  | { type: 'ready'; summary: ModelInitSummary; latency: LatencyEstimate }
  | { type: 'init-error'; message: string }
  | {
      type: 'stats';
      timing: ChunkTimingSummary;
      latency: LatencyEstimate;
      workerDropped: number;
      chunkFrames: number;
    }
  | {
      type: 'offline-result';
      requestId: number;
      samples: Float32Array;
      sampleRate: number;
      timing: ChunkTimingSummary;
      totalMs: number;
    }
  | { type: 'offline-error'; requestId: number; message: string }
  | { type: 'runtime-error'; message: string };
