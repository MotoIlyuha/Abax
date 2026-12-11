import { describe, expect, it } from 'vitest';
import { DpdfNetStreamingEngine, type TensorData, type TensorSession } from '../../src/audio-lab/dpdfnet-core';
import { RealFft, makeVorbisWindow } from '../../src/audio-lab/fft';
import { parseDpdfNetMetadata, readOnnxMetadata } from '../../src/audio-lab/onnx-meta';
import { BidirectionalResampler, Polyphase3xResampler } from '../../src/audio-lab/resampler';
import { BoundedAudioRingBuffer } from '../../src/audio-lab/ring-buffer';
import { RollingChunkStats } from '../../src/audio-lab/stats';
import { decodeWav, encodeWav16, generateSyntheticTestSignal } from '../../src/audio-lab/wav';

/** Кодирует varint для тестового ModelProto. */
function encodeVarint(value: number): number[] {
  const out: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function encodeStringField(fieldNumber: number, str: string): number[] {
  const bytes = Array.from(new TextEncoder().encode(str));
  return [...encodeVarint((fieldNumber << 3) | 2), ...encodeVarint(bytes.length), ...bytes];
}

function buildTestOnnxProto(props: Record<string, string>): Uint8Array {
  const bytes: number[] = [];
  // field 1: ir_version = 8 (varint)
  bytes.push((1 << 3) | 0, 8);
  // field 7: фиктивный граф длиной 128 байт (проверяем быстрый пропуск)
  bytes.push(...encodeVarint((7 << 3) | 2), ...encodeVarint(128), ...new Array(128).fill(0x2a));
  // field 14: metadata_props (StringStringEntryProto)
  for (const [k, v] of Object.entries(props)) {
    const entry = [...encodeStringField(1, k), ...encodeStringField(2, v)];
    bytes.push(...encodeVarint((14 << 3) | 2), ...encodeVarint(entry.length), ...entry);
  }
  return new Uint8Array(bytes);
}

describe('audio-lab: RealFft и окно Vorbis', () => {
  it('окно Vorbis удовлетворяет COLA при 50% перекрытии для 320 и 960', () => {
    for (const n of [320, 960]) {
      const w = makeVorbisWindow(n);
      const half = n / 2;
      for (let i = 0; i < half; i++) {
        const sumSq = w[i] * w[i] + w[i + half] * w[i + half];
        expect(sumSq).toBeCloseTo(1.0, 5);
      }
    }
  });

  it('rfft/irfft восстанавливает произвольный сигнал для n=320 и n=960 с ошибкой < 1e-5', () => {
    for (const n of [320, 960]) {
      const fft = new RealFft(n);
      const x = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        x[i] = Math.sin((2 * Math.PI * 7 * i) / n) * 0.6 + Math.cos((2 * Math.PI * 23 * i) / n) * 0.3;
      }
      const spec = new Float32Array(fft.bins * 2);
      const y = new Float32Array(n);
      fft.rfft(x, spec);
      fft.irfft(spec, y);

      let maxErr = 0;
      for (let i = 0; i < n; i++) {
        maxErr = Math.max(maxErr, Math.abs(x[i] - y[i]));
      }
      expect(maxErr).toBeLessThan(1e-5);

      // Проверяем пик спектра точно на 7-м бине
      const mag7 = Math.hypot(spec[7 * 2], spec[7 * 2 + 1]);
      expect(mag7).toBeCloseTo((0.6 * n) / 2, 2);
    }
  });
});

describe('audio-lab: потоковый ресемплер', () => {
  it('Polyphase3xResampler сохраняет единичный коэффициент на DC и подавляет 12 кГц > 50 дБ', () => {
    const rs = new Polyphase3xResampler();
    // DC
    const dcIn = new Float32Array(4800).fill(0.5);
    const dc16 = rs.downsample3x(dcIn);
    const dcBack = rs.upsample3x(dc16);
    expect(dc16[dc16.length - 1]).toBeCloseTo(0.5, 3);
    expect(dcBack[dcBack.length - 1]).toBeCloseTo(0.5, 3);

    // 12 кГц на 48 кГц выше Найквиста 16 кГц (8 кГц) -> должен сильно подавляться
    rs.reset();
    const hi = new Float32Array(4800);
    for (let i = 0; i < hi.length; i++) hi[i] = Math.sin((2 * Math.PI * 12000 * i) / 48000);
    const hi16 = rs.downsample3x(hi);
    // Смотрим установившийся участок после переходного процесса
    let rms = 0;
    for (let i = 100; i < hi16.length; i++) rms += hi16[i] * hi16[i];
    rms = Math.sqrt(rms / (hi16.length - 100));
    const attenDb = 20 * Math.log10(rms / Math.SQRT1_2);
    expect(attenDb).toBeLessThan(-55);
  });

  it('BidirectionalResampler для 44.1 кГц <-> 16 кГц сохраняет тон 1 кГц', () => {
    const rs = new BidirectionalResampler(44100, 16000);
    const n = 4410;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = Math.sin((2 * Math.PI * 1000 * i) / 44100);
    const y16 = rs.toModel(x);
    const y44 = rs.toDevice(y16);
    expect(y16.length).toBeGreaterThan(1500);
    expect(y44.length).toBeGreaterThan(4200);
    // Проверяем сохранение энергии полезного тона 1 кГц
    let rmsIn = 0;
    let rmsOut = 0;
    for (let i = 400; i < 3800; i++) {
      rmsIn += x[i] * x[i];
      rmsOut += y44[i] * y44[i];
    }
    const ratio = Math.sqrt(rmsOut / rmsIn);
    expect(ratio).toBeGreaterThan(0.9);
    expect(ratio).toBeLessThan(1.1);
  });
});

describe('audio-lab: BoundedAudioRingBuffer', () => {
  it('ограничивает размер, сбрасывает старые отсчёты при переполнении и считает underrun', () => {
    const rb = new BoundedAudioRingBuffer(8);
    expect(rb.push(new Float32Array([1, 2, 3, 4]))).toBe(0);
    expect(rb.available).toBe(4);

    // Переполнение на 2 отсчёта -> 1 и 2 должны быть сброшены
    expect(rb.push(new Float32Array([5, 6, 7, 8, 9, 10]))).toBe(2);
    expect(rb.droppedSamples).toBe(2);
    expect(rb.available).toBe(8);

    // Ограничение глубины для защиты от дрейфа задержки
    expect(rb.trimTo(4)).toBe(4);
    expect(rb.available).toBe(4);

    const out = new Float32Array(6);
    const read = rb.pull(out);
    expect(read).toBe(4);
    expect(rb.underruns).toBe(1);
    expect(Array.from(out)).toEqual([7, 8, 9, 10, 0, 0]);
  });
});

describe('audio-lab: ONNX metadata parser и DpdfNetStreamingEngine', () => {
  it('извлекает metadata_props для t1_upstream и seq_bt_v1', () => {
    const erbFb = new Float32Array(161 * 32).fill(0.01);
    const erbBytes = new Uint8Array(erbFb.buffer);
    let bin = '';
    for (let i = 0; i < erbBytes.length; i++) bin += String.fromCharCode(erbBytes[i]);
    const erbB64 = btoa(bin);

    const proto = buildTestOnnxProto({
      fast_dpdfnet_format: 'seq_bt_v1',
      fast_dpdfnet_fixed_t: '4',
      sample_rate: '16000',
      state_size: '38256',
      erb_norm_init: Array(32).fill('-60').join(','),
      spec_norm_init: Array(96).fill('0.001').join(','),
      erb_fb_f32_b64: erbB64,
    });

    const raw = readOnnxMetadata(proto);
    expect(raw.fast_dpdfnet_format).toBe('seq_bt_v1');

    const parsed = parseDpdfNetMetadata(proto);
    expect(parsed.format).toBe('seq_bt_v1');
    expect(parsed.fixedT).toBe(4);
    expect(parsed.erbFb?.length).toBe(161 * 32);
    expect(parsed.erbNormInit.length).toBe(32);
    expect(parsed.specNormInit.length).toBe(96);
  });

  it('DpdfNetStreamingEngine в режиме identity-pass восстанавливает сигнал без искажений (T=1 и Seq-BT)', async () => {
    // 1) T=1 identity session
    const t1Proto = buildTestOnnxProto({
      profile: 'dpdfnet_16khz',
      sample_rate: '16000',
      state_size: '256',
      erb_norm_init: Array(32).fill('-60').join(','),
      spec_norm_init: Array(96).fill('0.001').join(','),
    });
    const t1Meta = parseDpdfNetMetadata(t1Proto);
    const identityT1: TensorSession = {
      inputNames: ['spec', 'state_in'],
      outputNames: ['spec_e', 'state_out'],
      async run(feeds: Record<string, TensorData>) {
        return {
          spec_e: { data: feeds.spec.data.slice(), dims: feeds.spec.dims },
          state_out: { data: feeds.state_in.data.slice(), dims: feeds.state_in.dims },
        };
      },
    };
    const engT1 = new DpdfNetStreamingEngine(identityT1, t1Meta, 16000);
    const sig = new Float32Array(1600);
    for (let i = 0; i < sig.length; i++) sig[i] = Math.sin((2 * Math.PI * 440 * i) / 16000) * 0.5;
    const outT1 = await engT1.processDeviceChunk(sig, 1);
    // Сдвиг каузального STFT+OLA ровно 1 hop (160 отсчётов)
    let maxErr = 0;
    for (let i = 160; i < sig.length; i++) {
      maxErr = Math.max(maxErr, Math.abs(outT1[i] - sig[i - 160]));
    }
    expect(maxErr).toBeLessThan(1e-4);

    // 2) Seq-BT identity session (spec_e = spec_scaled * 320)
    const erbFb = new Float32Array(161 * 32).fill(0.01);
    let bin = '';
    const erbBytes = new Uint8Array(erbFb.buffer);
    for (let i = 0; i < erbBytes.length; i++) bin += String.fromCharCode(erbBytes[i]);
    const btProto = buildTestOnnxProto({
      fast_dpdfnet_format: 'seq_bt_v1',
      sample_rate: '16000',
      state_size: '38256',
      erb_norm_init: Array(32).fill('-60').join(','),
      spec_norm_init: Array(96).fill('0.001').join(','),
      erb_fb_f32_b64: btoa(bin),
    });
    const btMeta = parseDpdfNetMetadata(btProto);
    const identityBt: TensorSession = {
      inputNames: ['erb_feat', 'spec_feat', 'spec_scaled'],
      outputNames: ['spec_e'],
      async run(feeds: Record<string, TensorData>) {
        const sc = feeds.spec_scaled.data;
        const specE = new Float32Array(sc.length);
        for (let i = 0; i < sc.length; i++) specE[i] = sc[i] * 320;
        return {
          spec_e: { data: specE, dims: feeds.spec_scaled.dims },
          erb_c0_buf_out: feeds.erb_c0_buf,
          df_c0_buf_out: feeds.df_c0_buf,
          h_enc_out: feeds.h_enc,
          h_erb_out: feeds.h_erb,
          h_df_out: feeds.h_df,
          df_convp_buf_out: feeds.df_convp_buf,
          mask_spec_buf_out: feeds.mask_spec_buf,
          coefs_buf_out: feeds.coefs_buf,
          df_spec_buf_out: feeds.df_spec_buf,
        };
      },
    };
    const engBt = new DpdfNetStreamingEngine(identityBt, btMeta, 16000);
    const outBt = await engBt.processDeviceChunk(sig, 4); // 10 кадров -> 2 полных чанка по T=4 (8 кадров = 1280 отсчётов)
    expect(outBt.length).toBe(1280);
    let maxErrBt = 0;
    for (let i = 160; i < outBt.length; i++) {
      maxErrBt = Math.max(maxErrBt, Math.abs(outBt[i] - sig[i - 160]));
    }
    expect(maxErrBt).toBeLessThan(1e-4);
  });
});

describe('audio-lab: WAV и RollingChunkStats', () => {
  it('кодирует и декодирует 16-битный WAV и вычисляет P50/P95/P99', () => {
    const { noisy } = generateSyntheticTestSignal(16000, 1);
    const wav = encodeWav16(noisy, 16000);
    const dec = decodeWav(wav);
    expect(dec.sampleRate).toBe(16000);
    expect(dec.samples.length).toBe(noisy.length);

    const stats = new RollingChunkStats(100);
    for (let i = 1; i <= 100; i++) stats.record(i);
    const s = stats.summarize(20);
    expect(s.p50Ms).toBe(50);
    expect(s.p95Ms).toBe(95);
    expect(s.p99Ms).toBe(99);
    expect(s.maxMs).toBe(100);
    expect(s.meanMs).toBeCloseTo(50.5, 5);
  });
});

describe('audio-lab: 5 режимов и адаптер под PR #71 (AudioTrackProcessor / ExternalDenoiserSpec)', () => {
  it('корректно классифицирует нейросетевые режимы и формирует ленивые ExternalDenoiserSpec', async () => {
    const { isNeuralMode } = await import('../../src/audio-lab/audio-pipeline');
    const {
      DEEPFILTERNET3_INT8_DENOISER_SPEC,
      RNNOISE_DENOISER_SPEC,
      createExternalDenoiserSpec,
    } = await import('../../src/audio-lab/calls-adapter');

    expect(isNeuralMode('raw')).toBe(false);
    expect(isNeuralMode('webrtc')).toBe(false);
    expect(isNeuralMode('fast-dpdfnet')).toBe(true);
    expect(isNeuralMode('rnnoise')).toBe(true);
    expect(isNeuralMode('dfn3')).toBe(true);
    expect(isNeuralMode('double-test')).toBe(true);

    expect(RNNOISE_DENOISER_SPEC.id).toBe('rnnoise-wasm');
    expect(RNNOISE_DENOISER_SPEC.workletModuleUrl).toBeTruthy();
    const rnProc = await RNNOISE_DENOISER_SPEC.loader();
    expect(rnProc.id).toBe('rnnoise-wasm');
    expect(typeof rnProc.create).toBe('function');

    expect(DEEPFILTERNET3_INT8_DENOISER_SPEC.id).toBe('dfn3-int8-wasm');
    const dfnProc = await DEEPFILTERNET3_INT8_DENOISER_SPEC.loader();
    expect(dfnProc.id).toBe('dfn3-int8-wasm');

    const custom = createExternalDenoiserSpec({
      kind: 'dfn3-fp32',
      id: 'custom-dfn3',
      label: 'Тестовый DFN3',
    });
    expect(custom.id).toBe('custom-dfn3');
    expect((await custom.loader()).label).toBe('Тестовый DFN3');
  });
});

