/**
 * Кодирование и декодирование WAV (PCM 16-бит / Float32, моно/стерео) и генерация
 * детерминированных тестовых сценариев для локальной проверки без сторонних серверов.
 */

export interface DecodedWav {
  samples: Float32Array;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
}

/** Декодирует локальный WAV-файл в моно Float32Array в диапазоне [-1, 1]. */
export function decodeWav(buffer: ArrayBuffer): DecodedWav {
  const view = new DataView(buffer);
  if (buffer.byteLength < 44) throw new Error('Файл слишком короткий для WAV');
  const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11));
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('Неподдерживаемый заголовок файла (ожидается RIFF/WAVE)');
  }

  let audioFormat = 1;
  let channels = 1;
  let sampleRate = 16000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  let pos = 12;
  while (pos + 8 <= buffer.byteLength) {
    const id = String.fromCharCode(
      view.getUint8(pos),
      view.getUint8(pos + 1),
      view.getUint8(pos + 2),
      view.getUint8(pos + 3),
    );
    const size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ') {
      audioFormat = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(size, buffer.byteLength - body);
      break;
    }
    pos = body + size + (size & 1);
  }

  if (dataOffset < 0 || dataSize <= 0) throw new Error('В WAV отсутствует секция data');
  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error(`Поддерживается только несжатый PCM (1) или IEEE Float (3), получено: ${audioFormat}`);
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameCount = Math.floor(dataSize / (bytesPerSample * channels));
  const out = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      const off = dataOffset + (i * channels + ch) * bytesPerSample;
      let val = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        val = view.getFloat32(off, true);
      } else if (bitsPerSample === 16) {
        val = view.getInt16(off, true) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = view.getUint8(off);
        const b1 = view.getUint8(off + 1);
        const b2 = view.getUint8(off + 2);
        let s = b0 | (b1 << 8) | (b2 << 16);
        if (s & 0x800000) s |= ~0xffffff;
        val = s / 8388608;
      } else if (bitsPerSample === 32) {
        val = view.getInt32(off, true) / 2147483648;
      } else {
        throw new Error(`Неподдерживаемая разрядность WAV: ${bitsPerSample} бит`);
      }
      sum += val;
    }
    out[i] = sum / channels;
  }

  return { samples: out, sampleRate, channels, bitsPerSample };
}

/** Кодирует моно Float32Array в 16-битный PCM WAV. */
export function encodeWav16(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const dataLen = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataLen);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataLen, true);

  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, Math.round(clamped * 32767), true);
    off += 2;
  }
  return buf;
}

/** Простой детерминированный ГПСЧ (Mulberry32) для воспроизводимого синтеза шумов. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Генерирует формантный речеподобный сигнал с паузами и шумом (вентилятор + щелчки клавиш) для локальной проверки. */
export function generateSyntheticTestSignal(sampleRate = 48000, durationSec = 5): {
  clean: Float32Array;
  noisy: Float32Array;
} {
  const n = Math.floor(sampleRate * durationSec);
  const clean = new Float32Array(n);
  const noisy = new Float32Array(n);
  const rng = makeRng(20261211);

  let phase = 0;
  let pink = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    // Пауза в 1.6..2.4 с и 3.8..4.4 с для оценки подавления шума в тишине
    const active = (t >= 0.3 && t < 1.6) || (t >= 2.4 && t < 3.8) || (t >= 4.4 && t < 4.9);
    const env = active ? 0.5 + 0.5 * Math.sin(2 * Math.PI * 3.1 * t) ** 2 : 0;
    const f0 = 145 + 22 * Math.sin(2 * Math.PI * 1.2 * t);
    phase += (2 * Math.PI * f0) / sampleRate;

    let v = 0;
    for (let h = 1; h <= 9; h++) {
      v += (1 / Math.pow(h, 1.15)) * Math.sin(h * phase);
    }
    const speech = v * 0.22 * env;
    clean[i] = speech;

    // Стационарный шум вентилятора (розовый шум + гул 120 Гц)
    const white = rng() * 2 - 1;
    pink = 0.94 * pink + 0.06 * white;
    let noise = pink * 0.14 + 0.025 * Math.sin(2 * Math.PI * 120 * t);

    // Короткие импульсы клавиш / мыши каждые 0.35 с
    const clickPos = t % 0.35;
    if (clickPos < 0.008) {
      noise += Math.exp(-clickPos * 450) * white * 0.45;
    }

    noisy[i] = Math.max(-0.98, Math.min(0.98, speech + noise));
  }

  return { clean, noisy };
}
