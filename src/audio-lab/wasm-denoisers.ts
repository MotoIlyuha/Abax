/**
 * Локальные WASM-движки шумоподавления 48 кГц без внешних JS-фреймворков и ONNX Runtime:
 * - RNNoise WASM (xiph/rnnoise, BSD-3-Clause, 48 кГц, кадр 480 сэмплов = 10 мс, ~132-157 КБ);
 * - DeepFilterNet3 WASM (Rikorose/DeepFilterNet, MIT / Apache-2.0, 48 кГц, кадр 480 сэмплов = 10 мс,
 *   397 КБ WASM + 7.6 МБ INT8 или 13.8 МБ FP32).
 */

import type { LatencyEstimate } from './dpdfnet-core';
import { StreamingSincResampler } from './resampler';

export type WasmDenoiserKind = 'rnnoise' | 'dfn3-int8' | 'dfn3-fp32';

export interface WasmDenoiserOfflineResult {
  output: Float32Array;
  inferenceMs: number[];
  totalMs: number;
}

const HOP_48K = 480;
const MODEL_SR = 48000;

type WasmFn = (...args: number[]) => number;
type WasmExports = Record<string, unknown> & { memory: WebAssembly.Memory };

function instantiateBareWasm(bytes: ArrayBuffer | Uint8Array): WasmExports {
  const buf = bytes instanceof ArrayBuffer ? bytes : bytes.slice().buffer;
  const mod = new WebAssembly.Module(buf);
  let memoryRef: WebAssembly.Memory | null = null;
  const imports: Record<string, Record<string, unknown>> = {};

  for (const imp of WebAssembly.Module.imports(mod)) {
    const ns = (imports[imp.module] ??= {});
    if (imp.kind === 'function') {
      if (imp.name === 'emscripten_memcpy_big') {
        ns[imp.name] = (dest: number, src: number, num: number) => {
          if (!memoryRef) return dest;
          const buf = new Uint8Array(memoryRef.buffer);
          buf.copyWithin(dest, src, src + num);
          return dest;
        };
      } else if (imp.name === 'emscripten_resize_heap') {
        ns[imp.name] = (requestedSize: number) => {
          if (!memoryRef) return 0;
          const cur = memoryRef.buffer.byteLength;
          if (requestedSize <= cur) return 1;
          const pages = Math.ceil((requestedSize - cur) / 65536);
          try {
            memoryRef.grow(pages);
            return 1;
          } catch {
            return 0;
          }
        };
      } else {
        ns[imp.name] = () => 0;
      }
    } else if (imp.kind === 'memory') {
      memoryRef = new WebAssembly.Memory({ initial: 256 });
      ns[imp.name] = memoryRef;
    } else if (imp.kind === 'table') {
      ns[imp.name] = new WebAssembly.Table({ initial: 0, element: 'anyfunc' });
    } else if (imp.kind === 'global') {
      ns[imp.name] = new WebAssembly.Global({ value: 'i32', mutable: false }, 0);
    }
  }

  const instance = new WebAssembly.Instance(mod, imports as WebAssembly.Imports);
  const ex = instance.exports as WasmExports;
  if (ex.memory) memoryRef = ex.memory;
  if (typeof ex._initialize === 'function') {
    (ex._initialize as WasmFn)();
  } else if (typeof ex.__wasm_call_ctors === 'function') {
    (ex.__wasm_call_ctors as WasmFn)();
  }
  return ex;
}

function requireFn(ex: WasmExports, name: string): WasmFn {
  const fn = ex[name];
  if (typeof fn !== 'function') {
    throw new Error(`В WASM-модуле отсутствует экспорт "${name}"`);
  }
  return fn as WasmFn;
}

/**
 * Потоковый движок RNNoise WASM (48 кГц, 10 мс кадр = 480 сэмплов).
 * Поддерживает bare-ABI (rn_create/rn_process) и Emscripten ABI (rnnoise_create/rnnoise_process_frame).
 */
export class RnnoiseWasmEngine {
  readonly profile = 'rnnoise_48k_wasm';
  readonly format = 'rnnoise_wasm' as const;
  readonly sampleRate = MODEL_SR;
  readonly fixedT = 1;
  readonly stateSize = 0;

  private readonly ex: WasmExports;
  private readonly mallocFn: WasmFn;
  private readonly freeFn: WasmFn | null;
  private readonly createFn: WasmFn;
  private readonly destroyFn: WasmFn | null;
  private readonly processFn: WasmFn;
  private readonly emscriptenArgOrder: boolean;
  private readonly inPtr: number;
  private readonly outPtr: number;
  private statePtr: number;
  private f32View: Float32Array;
  private readonly deviceSampleRate: number;
  private readonly to48k: StreamingSincResampler | null;
  private readonly from48k: StreamingSincResampler | null;
  private inPending = new Float32Array(0);
  private readonly frameOut = new Float32Array(HOP_48K);

  constructor(wasmBytes: ArrayBuffer | Uint8Array, deviceSampleRate = MODEL_SR) {
    this.deviceSampleRate = deviceSampleRate;
    this.ex = instantiateBareWasm(wasmBytes);
    this.mallocFn = requireFn(this.ex, 'malloc');
    this.freeFn = typeof this.ex.free === 'function' ? (this.ex.free as WasmFn) : null;

    if (typeof this.ex.rn_create === 'function' && typeof this.ex.rn_process === 'function') {
      this.createFn = this.ex.rn_create as WasmFn;
      this.processFn = this.ex.rn_process as WasmFn;
      this.destroyFn = typeof this.ex.rn_destroy === 'function' ? (this.ex.rn_destroy as WasmFn) : null;
      this.emscriptenArgOrder = false;
    } else if (
      typeof this.ex.rnnoise_create === 'function' &&
      typeof this.ex.rnnoise_process_frame === 'function'
    ) {
      this.createFn = this.ex.rnnoise_create as WasmFn;
      this.processFn = this.ex.rnnoise_process_frame as WasmFn;
      this.destroyFn = typeof this.ex.rnnoise_destroy === 'function' ? (this.ex.rnnoise_destroy as WasmFn) : null;
      this.emscriptenArgOrder = true;
    } else {
      throw new Error('Неподдерживаемый ABI RNNoise WASM (ожидались rn_create/rn_process или rnnoise_create/rnnoise_process_frame)');
    }

    this.inPtr = this.mallocFn(HOP_48K * 4);
    this.outPtr = this.mallocFn(HOP_48K * 4);
    this.statePtr = this.emscriptenArgOrder ? this.createFn(0) : this.createFn();
    if (!this.statePtr) {
      throw new Error('RNNoise WASM: не удалось создать состояние');
    }
    this.f32View = new Float32Array(this.ex.memory.buffer);
    this.to48k = deviceSampleRate !== MODEL_SR ? new StreamingSincResampler(deviceSampleRate, MODEL_SR) : null;
    this.from48k = deviceSampleRate !== MODEL_SR ? new StreamingSincResampler(MODEL_SR, deviceSampleRate) : null;
  }

  private heap(): Float32Array {
    if (this.f32View.buffer !== this.ex.memory.buffer) {
      this.f32View = new Float32Array(this.ex.memory.buffer);
    }
    return this.f32View;
  }

  processFrame48k(input: Float32Array, out: Float32Array, outOffset = 0): void {
    let h = this.heap();
    const ib = this.inPtr >> 2;
    for (let i = 0; i < HOP_48K; i++) {
      const v = input[i];
      h[ib + i] = Number.isFinite(v) ? v * 32768 : 0;
    }
    if (this.emscriptenArgOrder) {
      this.processFn(this.statePtr, this.outPtr, this.inPtr);
    } else {
      this.processFn(this.statePtr, this.inPtr, this.outPtr);
    }
    h = this.heap();
    const ob = this.outPtr >> 2;
    for (let i = 0; i < HOP_48K; i++) {
      const v = h[ob + i] / 32768;
      out[outOffset + i] = Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
    }
  }

  reset(): void {
    if (this.destroyFn && this.statePtr) {
      this.destroyFn(this.statePtr);
    }
    this.statePtr = this.emscriptenArgOrder ? this.createFn(0) : this.createFn();
    this.to48k?.reset();
    this.from48k?.reset();
    this.inPending = new Float32Array(0);
  }

  dispose(): void {
    if (this.destroyFn && this.statePtr) {
      this.destroyFn(this.statePtr);
      this.statePtr = 0;
    }
    if (this.freeFn) {
      this.freeFn(this.inPtr);
      this.freeFn(this.outPtr);
    }
  }

  async processDeviceChunk(deviceSamples: Float32Array, _chunkFrames = 1): Promise<Float32Array> {
    const samples48 = this.to48k ? this.to48k.process(deviceSamples) : deviceSamples;
    const merged = new Float32Array(this.inPending.length + samples48.length);
    merged.set(this.inPending, 0);
    merged.set(samples48, this.inPending.length);

    const nFrames = Math.floor(merged.length / HOP_48K);
    const consumed = nFrames * HOP_48K;
    this.inPending = merged.subarray(consumed).slice();

    if (nFrames === 0) return new Float32Array(0);
    const out48 = new Float32Array(consumed);
    for (let f = 0; f < nFrames; f++) {
      this.processFrame48k(merged.subarray(f * HOP_48K, (f + 1) * HOP_48K), this.frameOut, 0);
      out48.set(this.frameOut, f * HOP_48K);
    }
    return this.from48k ? this.from48k.process(out48) : out48;
  }

  async enhanceOffline(samples: Float32Array, sampleRate: number): Promise<WasmDenoiserOfflineResult> {
    this.reset();
    const tTotal0 = performance.now();
    const up = sampleRate !== MODEL_SR ? new StreamingSincResampler(sampleRate, MODEL_SR) : null;
    const down = sampleRate !== MODEL_SR ? new StreamingSincResampler(MODEL_SR, sampleRate) : null;
    const pcm48 = up ? up.process(samples) : samples;

    // Дописываем 1 кадр (10 мс) тишины для компенсации задержки RNNoise (480 сэмплов)
    const padded = new Float32Array(pcm48.length + HOP_48K);
    padded.set(pcm48, 0);
    const nFrames = Math.ceil(padded.length / HOP_48K);
    const outPadded = new Float32Array(nFrames * HOP_48K);
    const inferenceMs: number[] = [];
    const frameBuf = new Float32Array(HOP_48K);

    for (let f = 0; f < nFrames; f++) {
      frameBuf.fill(0);
      const start = f * HOP_48K;
      const avail = Math.min(HOP_48K, padded.length - start);
      frameBuf.set(padded.subarray(start, start + avail), 0);
      const t0 = performance.now();
      this.processFrame48k(frameBuf, outPadded, start);
      inferenceMs.push(performance.now() - t0);
    }

    const aligned48 = outPadded.subarray(HOP_48K, HOP_48K + pcm48.length);
    const outRaw = down ? down.process(aligned48) : aligned48.slice();
    const output = new Float32Array(samples.length);
    output.set(outRaw.subarray(0, Math.min(outRaw.length, output.length)), 0);
    return { output, inferenceMs, totalMs: performance.now() - tTotal0 };
  }

  estimateLatency(_chunkFrames = 1): LatencyEstimate {
    const algorithmicMs = 10;
    const chunkAccumulationMs = (128 / this.deviceSampleRate) * 1000;
    const resamplingMs = this.deviceSampleRate === MODEL_SR ? 0 : 1.5;
    return {
      algorithmicMs,
      chunkAccumulationMs,
      resamplingMs,
      structuralTotalMs: algorithmicMs + chunkAccumulationMs + resamplingMs,
    };
  }
}

/**
 * Потоковый движок DeepFilterNet3 WASM (48 кГц, 10 мс кадр = 480 сэмплов).
 * Использует bare-ABI WASM SIMD ядро (dfn.wasm ~397 КБ + dfn_weights_int8.pack 7.6 МБ или FP32 13.8 МБ).
 */
export class DeepFilterNet3WasmEngine {
  readonly profile: string;
  readonly format = 'dfn3_wasm' as const;
  readonly sampleRate = MODEL_SR;
  readonly fixedT = 1;
  readonly stateSize = 0;

  private readonly ex: WasmExports;
  private readonly mallocFn: WasmFn;
  private readonly processFn: WasmFn;
  private readonly resetGrusFn: WasmFn | null;
  private readonly setBetaFn: WasmFn | null;
  private readonly setGruLeakFn: WasmFn | null;
  private readonly inPtr: number;
  private readonly outPtr: number;
  private readonly statePtr: number;
  private f32View: Float32Array;
  private readonly deviceSampleRate: number;
  private readonly to48k: StreamingSincResampler | null;
  private readonly from48k: StreamingSincResampler | null;
  private inPending = new Float32Array(0);
  private readonly frameOut = new Float32Array(HOP_48K);

  constructor(
    wasmBytes: ArrayBuffer | Uint8Array,
    weightsBytes: ArrayBuffer | Uint8Array,
    quantizedInt8: boolean,
    deviceSampleRate = MODEL_SR,
  ) {
    this.profile = quantizedInt8 ? 'dfn3_48k_int8_wasm' : 'dfn3_48k_fp32_wasm';
    this.deviceSampleRate = deviceSampleRate;
    this.ex = instantiateBareWasm(wasmBytes);
    this.mallocFn = requireFn(this.ex, 'df_lite_malloc');
    this.processFn = requireFn(this.ex, 'df_lite_process');
    const createFn = requireFn(this.ex, quantizedInt8 ? 'df_lite_create_i8' : 'df_lite_create');
    this.resetGrusFn = typeof this.ex.df_lite_reset_grus === 'function' ? (this.ex.df_lite_reset_grus as WasmFn) : null;
    this.setBetaFn = typeof this.ex.df_lite_set_beta === 'function' ? (this.ex.df_lite_set_beta as WasmFn) : null;
    this.setGruLeakFn =
      typeof this.ex.df_lite_set_gru_leak === 'function' ? (this.ex.df_lite_set_gru_leak as WasmFn) : null;

    this.inPtr = this.mallocFn(HOP_48K * 4);
    this.outPtr = this.mallocFn(HOP_48K * 4);
    const w = weightsBytes instanceof Uint8Array ? weightsBytes : new Uint8Array(weightsBytes);
    const wPtr = this.mallocFn(w.byteLength);
    new Uint8Array(this.ex.memory.buffer).set(w, wPtr);
    this.statePtr = createFn(wPtr, w.byteLength);
    if (!this.statePtr) {
      throw new Error('DeepFilterNet3 WASM: не удалось инициализировать модель с переданными весами');
    }

    // Рекомендуемые параметры потоковой стабильности (как в web-denoise / Longpipe)
    this.setBetaFn?.(this.statePtr, 0.03);
    this.setGruLeakFn?.(this.statePtr, 0.9995);

    this.f32View = new Float32Array(this.ex.memory.buffer);
    this.to48k = deviceSampleRate !== MODEL_SR ? new StreamingSincResampler(deviceSampleRate, MODEL_SR) : null;
    this.from48k = deviceSampleRate !== MODEL_SR ? new StreamingSincResampler(MODEL_SR, deviceSampleRate) : null;
  }

  private heap(): Float32Array {
    if (this.f32View.buffer !== this.ex.memory.buffer) {
      this.f32View = new Float32Array(this.ex.memory.buffer);
    }
    return this.f32View;
  }

  processFrame48k(input: Float32Array, out: Float32Array, outOffset = 0): void {
    let h = this.heap();
    const ib = this.inPtr >> 2;
    for (let i = 0; i < HOP_48K; i++) {
      const v = input[i];
      h[ib + i] = Number.isFinite(v) ? v : 0;
    }
    this.processFn(this.statePtr, this.inPtr, this.outPtr);
    h = this.heap();
    const ob = this.outPtr >> 2;
    for (let i = 0; i < HOP_48K; i++) {
      const v = h[ob + i];
      out[outOffset + i] = Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
    }
  }

  reset(): void {
    this.resetGrusFn?.(this.statePtr);
    this.to48k?.reset();
    this.from48k?.reset();
    this.inPending = new Float32Array(0);
  }

  async processDeviceChunk(deviceSamples: Float32Array, _chunkFrames = 1): Promise<Float32Array> {
    const samples48 = this.to48k ? this.to48k.process(deviceSamples) : deviceSamples;
    const merged = new Float32Array(this.inPending.length + samples48.length);
    merged.set(this.inPending, 0);
    merged.set(samples48, this.inPending.length);

    const nFrames = Math.floor(merged.length / HOP_48K);
    const consumed = nFrames * HOP_48K;
    this.inPending = merged.subarray(consumed).slice();

    if (nFrames === 0) return new Float32Array(0);
    const out48 = new Float32Array(consumed);
    for (let f = 0; f < nFrames; f++) {
      this.processFrame48k(merged.subarray(f * HOP_48K, (f + 1) * HOP_48K), this.frameOut, 0);
      out48.set(this.frameOut, f * HOP_48K);
    }
    return this.from48k ? this.from48k.process(out48) : out48;
  }

  async enhanceOffline(samples: Float32Array, sampleRate: number): Promise<WasmDenoiserOfflineResult> {
    this.reset();
    const tTotal0 = performance.now();
    const up = sampleRate !== MODEL_SR ? new StreamingSincResampler(sampleRate, MODEL_SR) : null;
    const down = sampleRate !== MODEL_SR ? new StreamingSincResampler(MODEL_SR, sampleRate) : null;
    const pcm48 = up ? up.process(samples) : samples;

    // Внутренняя задержка DeepFilterNet3 = 1440 сэмплов (3 кадра = 30 мс)
    const lag = 1440;
    const padded = new Float32Array(pcm48.length + lag);
    padded.set(pcm48, 0);
    const nFrames = Math.ceil(padded.length / HOP_48K);
    const outPadded = new Float32Array(nFrames * HOP_48K);
    const inferenceMs: number[] = [];
    const frameBuf = new Float32Array(HOP_48K);

    for (let f = 0; f < nFrames; f++) {
      frameBuf.fill(0);
      const start = f * HOP_48K;
      const avail = Math.min(HOP_48K, padded.length - start);
      frameBuf.set(padded.subarray(start, start + avail), 0);
      const t0 = performance.now();
      this.processFrame48k(frameBuf, outPadded, start);
      inferenceMs.push(performance.now() - t0);
    }

    const aligned48 = outPadded.subarray(lag, lag + pcm48.length);
    const outRaw = down ? down.process(aligned48) : aligned48.slice();
    const output = new Float32Array(samples.length);
    output.set(outRaw.subarray(0, Math.min(outRaw.length, output.length)), 0);
    return { output, inferenceMs, totalMs: performance.now() - tTotal0 };
  }

  estimateLatency(_chunkFrames = 1): LatencyEstimate {
    // 20 мс STFT/OLA (960 сэмплов) + 10 мс lookahead (df_lookahead = 1 кадр) = 30 мс
    const algorithmicMs = 30;
    const chunkAccumulationMs = (128 / this.deviceSampleRate) * 1000;
    const resamplingMs = this.deviceSampleRate === MODEL_SR ? 0 : 1.5;
    return {
      algorithmicMs,
      chunkAccumulationMs,
      resamplingMs,
      structuralTotalMs: algorithmicMs + chunkAccumulationMs + resamplingMs,
    };
  }
}
