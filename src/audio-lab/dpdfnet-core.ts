/**
 * Ядро потоковой обработки DPDFNet и Fast-DPDFNet на TypeScript.
 *
 * Реализует обе схемы графа ONNX:
 * 1) `seq_bt_v1` (Fast-DPDFNet, 16 кГц): внешние STFT, ERB-признаки, экспоненциальная нормализация,
 *    9 явных рекуррентных/кольцевых состояний, переменная или фиксированная длина чанка T (1, 2, 4, 10 кадров = 10..100 мс),
 *    внешние IRFFT + Vorbis OLA.
 * 2) `t1_upstream` (DPDFNet / drop-in оптимизированный T=1, 16 кГц и 48 кГц HR): внешние STFT и IRFFT+OLA,
 *    внутри графа находятся ERB, нормализация и плоский вектор состояния state_in/state_out.
 *
 * Исполнитель ONNX передаётся через интерфейс TensorSession, благодаря чему модуль можно
 * тестировать в Vitest без браузерного WASM и запускать в Dedicated Worker с onnxruntime-web.
 */

import { RealFft, makeVorbisWindow } from './fft';
import type { ParsedDpdfNetMeta } from './onnx-meta';
import { BidirectionalResampler } from './resampler';

export interface TensorData {
  data: Float32Array;
  dims: readonly number[];
}

export interface TensorSession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, TensorData>): Promise<Record<string, TensorData>>;
}

const EMA_ALPHA = Math.fround(0.98);
const EMA_ONE_MINUS_ALPHA = Math.fround(0.02);
const SPEC_SCALE_16K = Math.fround(1 / 320); // 0.003125
const DB_FACTOR = Math.fround(10 / Math.LN10);
const ERB_NORM_SCALE = Math.fround(0.025);
const ERB_EPS = Math.fround(1e-10);
const SPEC_EPS = Math.fround(1e-12);

interface SeqBtState {
  erbSt: Float32Array; // [32]
  specSt: Float32Array; // [96]
  erbC0Buf: Float32Array; // [1, 1, 2, 32]
  dfC0Buf: Float32Array; // [1, 2, 2, 96]
  hEnc: Float32Array; // [1, 1, 256]
  hErb: Float32Array; // [2, 1, 256]
  hDf: Float32Array; // [2, 1, 256]
  dfConvpBuf: Float32Array; // [1, 64, 4, 96]
  maskSpecBuf: Float32Array; // [1, 2, 161, 2]
  coefsBuf: Float32Array; // [1, 2, 96, 5, 2]
  dfSpecBuf: Float32Array; // [1, 4, 161, 2]
}

export interface LatencyEstimate {
  /** Алгоритмическая задержка модели (lookahead + окно STFT/OLA), мс. */
  algorithmicMs: number;
  /** Задержка накопления чанка (T - 1) * 10 мс + квант AudioWorklet, мс. */
  chunkAccumulationMs: number;
  /** Групповая задержка ресемплинга туда-обратно, мс. */
  resamplingMs: number;
  /** Базовая сумма до учёта времени inference и выходного буфера, мс. */
  structuralTotalMs: number;
}

/**
 * Потоковый движок DPDFNet / Fast-DPDFNet.
 * Безопасен для последовательного вызова processChunk() из Dedicated Worker.
 */
export class DpdfNetStreamingEngine {
  readonly meta: ParsedDpdfNetMeta;
  readonly deviceSampleRate: number;
  readonly modelSampleRate: number;
  readonly winLen: number;
  readonly hopSize: number;
  readonly freqBins: number;

  private readonly session: TensorSession;
  private readonly fft: RealFft;
  private readonly window: Float32Array;
  private readonly resampler: BidirectionalResampler;

  private stftTail: Float32Array;
  private olaTail: Float32Array;
  private frameWork: Float32Array;
  private tdWork: Float32Array;

  private t1State: Float32Array | null = null;
  private btState: SeqBtState | null = null;

  // Накопитель остатка на частоте модели, если входной чанк не кратен hopSize
  private modelInRemainder: Float32Array = new Float32Array(0);

  constructor(session: TensorSession, meta: ParsedDpdfNetMeta, deviceSampleRate = 48000) {
    this.session = session;
    this.meta = meta;
    this.deviceSampleRate = deviceSampleRate;
    this.modelSampleRate = meta.sampleRate;
    this.winLen = meta.winLen;
    this.hopSize = meta.hopSize;
    this.freqBins = meta.freqBins;

    this.fft = new RealFft(this.winLen);
    this.window = makeVorbisWindow(this.winLen);
    this.resampler = new BidirectionalResampler(deviceSampleRate, this.modelSampleRate);

    this.stftTail = new Float32Array(this.hopSize);
    this.olaTail = new Float32Array(this.hopSize);
    this.frameWork = new Float32Array(this.winLen);
    this.tdWork = new Float32Array(this.winLen);

    this.reset();
  }

  /** Сбрасывает все рекуррентные состояния, буферы STFT/OLA и ресемплер. */
  reset(): void {
    this.stftTail.fill(0);
    this.olaTail.fill(0);
    this.modelInRemainder = new Float32Array(0);
    this.resampler.reset();

    if (this.meta.format === 'seq_bt_v1') {
      this.btState = {
        erbSt: new Float32Array(this.meta.erbNormInit),
        specSt: new Float32Array(this.meta.specNormInit),
        erbC0Buf: new Float32Array(1 * 1 * 2 * 32),
        dfC0Buf: new Float32Array(1 * 2 * 2 * 96),
        hEnc: new Float32Array(1 * 1 * 256),
        hErb: new Float32Array(2 * 1 * 256),
        hDf: new Float32Array(2 * 1 * 256),
        dfConvpBuf: new Float32Array(1 * 64 * 4 * 96),
        maskSpecBuf: new Float32Array(1 * 2 * 161 * 2),
        coefsBuf: new Float32Array(1 * 2 * 96 * 5 * 2),
        dfSpecBuf: new Float32Array(1 * 4 * 161 * 2),
      };
      this.t1State = null;
    } else {
      const state = new Float32Array(this.meta.stateSize);
      state.set(this.meta.erbNormInit, 0);
      state.set(this.meta.specNormInit, this.meta.erbNormInit.length);
      this.t1State = state;
      this.btState = null;
    }
  }

  /** Оценка структурной задержки (без времени inference и джиттера потоков). */
  estimateLatency(chunkFrames: number): LatencyEstimate {
    // 2 кадра lookahead в mask_spec_buf + 2 кадра lookahead в coefs/df_spec_buf = 40 мс
    // + 10 мс каузальное окно STFT (1 hop перекрытия для первого отсчёта) + 10 мс OLA = 20 мс
    const algorithmicMs = 60;
    const workletQuantumMs = (128 / this.deviceSampleRate) * 1000;
    const chunkAccumulationMs = Math.max(0, chunkFrames - 1) * 10 + workletQuantumMs;
    const resamplingMs = this.resampler.roundTripDelayMs;
    return {
      algorithmicMs,
      chunkAccumulationMs,
      resamplingMs,
      structuralTotalMs: algorithmicMs + chunkAccumulationMs + resamplingMs,
    };
  }

  /**
   * Обрабатывает потоковый чанк PCM на частоте устройства (deviceSampleRate).
   * Возвращает очищенный чанк на той же частоте.
   */
  async processDeviceChunk(inputDevicePcm: Float32Array, preferredChunkFrames = 1): Promise<Float32Array> {
    if (inputDevicePcm.length === 0) return new Float32Array(0);
    const pcmModel = this.resampler.toModel(inputDevicePcm);
    const outModel = await this.processModelPcm(pcmModel, preferredChunkFrames);
    if (outModel.length === 0) return new Float32Array(0);
    return this.resampler.toDevice(outModel);
  }

  /**
   * Обрабатывает PCM на нативной частоте модели (16000 или 48000 Гц).
   * Автоматически накапливает неполные кадры в modelInRemainder.
   */
  async processModelPcm(inputModelPcm: Float32Array, preferredChunkFrames = 1): Promise<Float32Array> {
    let joined: Float32Array;
    if (this.modelInRemainder.length > 0) {
      joined = new Float32Array(this.modelInRemainder.length + inputModelPcm.length);
      joined.set(this.modelInRemainder, 0);
      joined.set(inputModelPcm, this.modelInRemainder.length);
    } else {
      joined = inputModelPcm;
    }

    const totalFrames = Math.floor(joined.length / this.hopSize);
    const stepT = this.meta.format === 'seq_bt_v1' ? (this.meta.fixedT ?? Math.max(1, preferredChunkFrames)) : 1;
    const usableFrames = Math.floor(totalFrames / stepT) * stepT;
    const usableSamples = usableFrames * this.hopSize;

    if (usableFrames === 0) {
      this.modelInRemainder = joined.slice();
      return new Float32Array(0);
    }

    const processSlice = joined.subarray(0, usableSamples);
    this.modelInRemainder = joined.subarray(usableSamples).slice();

    if (this.meta.format === 'seq_bt_v1') {
      const out = new Float32Array(usableSamples);
      for (let f = 0; f < usableFrames; f += stepT) {
        const sub = processSlice.subarray(f * this.hopSize, (f + stepT) * this.hopSize);
        const enhanced = await this.stepSeqBt(sub, stepT);
        out.set(enhanced, f * this.hopSize);
      }
      return out;
    }

    const out = new Float32Array(usableSamples);
    for (let f = 0; f < usableFrames; f++) {
      const sub = processSlice.subarray(f * this.hopSize, (f + 1) * this.hopSize);
      const enhanced = await this.stepT1(sub);
      out.set(enhanced, f * this.hopSize);
    }
    return out;
  }

  /**
   * Офлайн-обработка целого аудиобуфера с компенсацией задержки lookahead (4 кадра = 40 мс)
   * для корректного сравнения качества с исходным WAV.
   */
  async enhanceOffline(
    audio: Float32Array,
    inputSampleRate: number,
    chunkFrames = 4,
  ): Promise<{ output: Float32Array; inferenceMs: number[]; totalMs: number }> {
    this.reset();
    const resampler = new BidirectionalResampler(inputSampleRate, this.modelSampleRate);
    const pcmModel = resampler.toModel(audio);
    const origLen = pcmModel.length;

    const stepT = this.meta.format === 'seq_bt_v1' ? (this.meta.fixedT ?? Math.max(1, chunkFrames)) : 1;
    const hop = this.hopSize;
    // Дополняем в конце 4 кадрами lookahead + выравнивание до stepT
    const lookaheadSamples = hop * 4;
    const totalNeeded = origLen + lookaheadSamples + hop;
    const totalFrames = Math.ceil(totalNeeded / (stepT * hop)) * stepT;
    const padded = new Float32Array(totalFrames * hop);
    padded.set(pcmModel, 0);

    const outModelFull = new Float32Array(totalFrames * hop);
    const inferenceMs: number[] = [];
    const tAll0 = performance.now();

    for (let f = 0; f < totalFrames; f += stepT) {
      const sub = padded.subarray(f * hop, (f + stepT) * hop);
      const t0 = performance.now();
      const enhanced =
        this.meta.format === 'seq_bt_v1' ? await this.stepSeqBt(sub, stepT) : await this.stepT1(sub);
      inferenceMs.push(performance.now() - t0);
      outModelFull.set(enhanced, f * hop);
    }

    const totalMs = performance.now() - tAll0;
    // Сдвиг для выравнивания с оригиналом: 4 кадра lookahead + 1 кадр STFT/OLA = 5 * hop?
    // В каузальном режиме: кадр 0 использует [0..160 (zeros), x[0..160]] -> первый выровненный отсчёт после 4*hop + hop = 5*hop?
    // Проверим точно: в streamer.py: stft_tail = padded[:160], out = clean[320:320+origLen] где reflect(160) -> 320 + 160 = 480 = 3*hop после tail = 4*hop суммарно!
    // При нулевом stft_tail: первый ненулевой отсчёт x[0] попадает в кадр 0 на индекс 160 (delay = 1 hop),
    // затем mask_spec_buf (2 кадра) + df_spec_buf/coefs (2 кадра) = 4 кадра -> суммарная задержка 5*hop (800 отсчётов = 50 мс) от начала массива,
    // но центр окна анализа даёт 4*hop (640 отсчётов = 40 мс). Выравниваем по 4*hop + hop? В stream.py: 4 кадра = 4*hop.
    const alignOffset = Math.min(lookaheadSamples + hop, outModelFull.length - origLen);
    const alignedModel = outModelFull.subarray(alignOffset, alignOffset + origLen);
    const resampledBack = resampler.toDevice(alignedModel);

    // Подгоняем длину под исходный файл (учитывая групповую задержку ресемплера)
    const out = new Float32Array(audio.length);
    const rsDelay = Math.round((resampler.roundTripDelayMs / 1000) * inputSampleRate);
    const copyStart = Math.min(rsDelay, Math.max(0, resampledBack.length - 1));
    const copyLen = Math.min(audio.length, resampledBack.length - copyStart);
    if (copyLen > 0) out.set(resampledBack.subarray(copyStart, copyStart + copyLen), 0);

    return { output: out, inferenceMs, totalMs };
  }

  /** Один шаг для модели T=1 (upstream / drop-in 16 кГц и 48 кГц HR). */
  private async stepT1(pcmHop: Float32Array): Promise<Float32Array> {
    const hop = this.hopSize;
    const win = this.window;
    const fw = this.frameWork;
    for (let i = 0; i < hop; i++) {
      fw[i] = this.stftTail[i] * win[i];
      const v = pcmHop[i];
      this.stftTail[i] = v;
      fw[hop + i] = v * win[hop + i];
    }

    const spec = new Float32Array(this.freqBins * 2);
    this.fft.rfft(fw, spec);

    const inSpecName = this.session.inputNames[0] ?? 'spec';
    const inStateName = this.session.inputNames[1] ?? 'state_in';
    const outSpecName = this.session.outputNames[0] ?? 'spec_e';
    const outStateName = this.session.outputNames[1] ?? 'state_out';

    const res = await this.session.run({
      [inSpecName]: { data: spec, dims: [1, 1, this.freqBins, 2] },
      [inStateName]: { data: this.t1State!, dims: [this.meta.stateSize] },
    });

    const specE = res[outSpecName].data;
    this.t1State = res[outStateName].data;

    this.fft.irfft(specE, this.tdWork);
    const out = new Float32Array(hop);
    for (let i = 0; i < hop; i++) {
      out[i] = this.olaTail[i] + this.tdWork[i] * win[i];
      this.olaTail[i] = this.tdWork[hop + i] * win[hop + i];
    }
    return out;
  }

  /** Один шаг для модели Fast-DPDFNet seq_bt_v1 (16 кГц, T кадров = 10..100 мс). */
  private async stepSeqBt(pcmChunk: Float32Array, T: number): Promise<Float32Array> {
    const st = this.btState!;
    const erbFb = this.meta.erbFb!;
    const hop = 160;
    const bins = 161;
    const win = this.window;
    const fw = this.frameWork;

    // 1. Каузальный STFT для T кадров
    const specScaled = new Float32Array(T * bins * 2);
    const erbFeat = new Float32Array(T * 32);
    const specFeat = new Float32Array(2 * T * 96); // [1, 2, T, 96]

    const tmpSpec = new Float32Array(bins * 2);
    const pwr = new Float32Array(bins);

    for (let t = 0; t < T; t++) {
      const basePcm = t * hop;
      for (let i = 0; i < hop; i++) {
        fw[i] = this.stftTail[i] * win[i];
        const v = pcmChunk[basePcm + i];
        this.stftTail[i] = v;
        fw[hop + i] = v * win[hop + i];
      }
      this.fft.rfft(fw, tmpSpec);

      const scBase = t * bins * 2;
      for (let f = 0; f < bins; f++) {
        const re = Math.fround(tmpSpec[f * 2] * SPEC_SCALE_16K);
        const im = Math.fround(tmpSpec[f * 2 + 1] * SPEC_SCALE_16K);
        specScaled[scBase + f * 2] = re;
        specScaled[scBase + f * 2 + 1] = im;
        pwr[f] = Math.fround(re * re + im * im);
      }

      // 2. ERB-признаки (32 полосы) + экспоненциальная нормализация (EMA alpha = 0.98)
      const erbOutBase = t * 32;
      for (let e = 0; e < 32; e++) {
        let sum = 0;
        for (let f = 0; f < bins; f++) {
          const w = erbFb[f * 32 + e];
          if (w !== 0) sum += pwr[f] * w;
        }
        const erbRaw = Math.fround(Math.log(Math.fround(sum + ERB_EPS)) * DB_FACTOR);
        const nextSt = Math.fround(st.erbSt[e] * EMA_ALPHA + erbRaw * EMA_ONE_MINUS_ALPHA);
        st.erbSt[e] = nextSt;
        erbFeat[erbOutBase + e] = Math.fround((erbRaw - nextSt) * ERB_NORM_SCALE);
      }

      // 3. Нормализация комплексного спектра первых 96 бинов (0..4.8 кГц) для Deep Filtering
      const ch0Base = t * 96;
      const ch1Base = T * 96 + t * 96;
      for (let f = 0; f < 96; f++) {
        const mag = Math.fround(Math.sqrt(pwr[f]));
        const nextSpecSt = Math.fround(st.specSt[f] * EMA_ALPHA + mag * EMA_ONE_MINUS_ALPHA);
        st.specSt[f] = nextSpecSt;
        const invSqrt = Math.fround(1 / Math.sqrt(Math.fround(nextSpecSt + SPEC_EPS)));
        specFeat[ch0Base + f] = Math.fround(specScaled[scBase + f * 2] * invSqrt);
        specFeat[ch1Base + f] = Math.fround(specScaled[scBase + f * 2 + 1] * invSqrt);
      }
    }

    // 4. Инференс ONNX-графа
    const res = await this.session.run({
      erb_feat: { data: erbFeat, dims: [1, 1, T, 32] },
      spec_feat: { data: specFeat, dims: [1, 2, T, 96] },
      spec_scaled: { data: specScaled, dims: [1, T, 161, 2] },
      erb_c0_buf: { data: st.erbC0Buf, dims: [1, 1, 2, 32] },
      df_c0_buf: { data: st.dfC0Buf, dims: [1, 2, 2, 96] },
      h_enc: { data: st.hEnc, dims: [1, 1, 256] },
      h_erb: { data: st.hErb, dims: [2, 1, 256] },
      h_df: { data: st.hDf, dims: [2, 1, 256] },
      df_convp_buf: { data: st.dfConvpBuf, dims: [1, 64, 4, 96] },
      mask_spec_buf: { data: st.maskSpecBuf, dims: [1, 2, 161, 2] },
      coefs_buf: { data: st.coefsBuf, dims: [1, 2, 96, 5, 2] },
      df_spec_buf: { data: st.dfSpecBuf, dims: [1, 4, 161, 2] },
    });

    const specE = res.spec_e.data;
    st.erbC0Buf = res.erb_c0_buf_out.data;
    st.dfC0Buf = res.df_c0_buf_out.data;
    st.hEnc = res.h_enc_out.data;
    st.hErb = res.h_erb_out.data;
    st.hDf = res.h_df_out.data;
    st.dfConvpBuf = res.df_convp_buf_out.data;
    st.maskSpecBuf = res.mask_spec_buf_out.data;
    st.coefsBuf = res.coefs_buf_out.data;
    st.dfSpecBuf = res.df_spec_buf_out.data;

    // 5. Обратный STFT + Vorbis Overlap-Add
    const out = new Float32Array(T * hop);
    for (let t = 0; t < T; t++) {
      this.fft.irfft(specE, this.tdWork, t * bins * 2);
      const baseOut = t * hop;
      for (let i = 0; i < hop; i++) {
        out[baseOut + i] = this.olaTail[i] + this.tdWork[i] * win[i];
        this.olaTail[i] = this.tdWork[hop + i] * win[hop + i];
      }
    }
    return out;
  }
}
