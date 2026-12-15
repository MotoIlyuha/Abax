/**
 * Потоковый ресемплер с линейной фазой для преобразования между частотой устройства
 * (обычно 48 кГц или 44.1 кГц) и рабочей частотой модели (16 кГц или 48 кГц).
 *
 * Для основного случая 48 кГц <-> 16 кГц (кратность 3:1) используется симметричный
 * полифазный КИХ-фильтр с окном Кайзера (49 отводов на 48 кГц, групповая задержка 0.5 мс в одну сторону).
 * Для произвольных частот (например, 44.1 кГц <-> 16 кГц) используется потоковая sinc-интерполяция
 * с антиалиасинговым срезом по min(inSr, outSr).
 */

/** Модифицированная функция Бесселя I0(x) для окна Кайзера. */
function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  const half = x * 0.5;
  for (let k = 1; k <= 25; k++) {
    term *= (half / k) * (half / k);
    sum += term;
    if (term < 1e-12 * sum) break;
  }
  return sum;
}

/** Проектирует симметричный ФНЧ КИХ с окном Кайзера (нормировка по сумме отводов = 1). */
export function designLowpassFir(numTaps: number, cutoffNorm: number, beta = 7.0): Float32Array {
  const taps = new Float32Array(numTaps);
  const center = (numTaps - 1) * 0.5;
  const invI0 = 1 / besselI0(beta);
  let sum = 0;
  for (let i = 0; i < numTaps; i++) {
    const n = i - center;
    const sinc = Math.abs(n) < 1e-9 ? 2 * cutoffNorm : Math.sin(2 * Math.PI * cutoffNorm * n) / (Math.PI * n);
    const ratio = (i - center) / center;
    const win = besselI0(beta * Math.sqrt(Math.max(0, 1 - ratio * ratio))) * invI0;
    const v = sinc * win;
    taps[i] = v;
    sum += v;
  }
  for (let i = 0; i < numTaps; i++) taps[i] /= sum;
  return taps;
}

/**
 * Потоковый полифазный ресемплер 3:1 (48 кГц -> 16 кГц и 16 кГц -> 48 кГц).
 * Групповая задержка: 24 отсчёта @ 48 кГц (0.50 мс) на децимацию + 24 отсчёта @ 48 кГц (0.50 мс) на интерполяцию.
 */
export class Polyphase3xResampler {
  /** Число отводов прототипного ФНЧ на 48 кГц. */
  static readonly TAPS = 49;
  /** Групповая задержка в одну сторону, мс (на 48 кГц). */
  static readonly ONE_WAY_DELAY_MS = ((Polyphase3xResampler.TAPS - 1) / 2 / 48000) * 1000;

  private readonly dnTaps: Float32Array;
  private readonly upBranches: [Float32Array, Float32Array, Float32Array];
  private readonly dnHist: Float32Array;
  private readonly upHist: Float32Array;
  private readonly upBranchLen: number;

  constructor() {
    // Срез 0.145 * 48 кГц = 6.96 кГц -> подавление алиасинга > 70 дБ выше 8 кГц
    this.dnTaps = designLowpassFir(Polyphase3xResampler.TAPS, 0.145, 7.2);
    this.dnHist = new Float32Array(Polyphase3xResampler.TAPS - 1);

    // 51 отвод (кратно 3 -> по 17 отводов в каждой из 3 полифазных ветвей) для 3x интерполяции
    const upProto = designLowpassFir(51, 0.145, 7.2);
    this.upBranchLen = 17;
    const b0 = new Float32Array(this.upBranchLen);
    const b1 = new Float32Array(this.upBranchLen);
    const b2 = new Float32Array(this.upBranchLen);
    for (let k = 0; k < this.upBranchLen; k++) {
      b0[k] = upProto[k * 3] * 3;
      b1[k] = upProto[k * 3 + 1] * 3;
      b2[k] = upProto[k * 3 + 2] * 3;
    }
    this.upBranches = [b0, b1, b2];
    this.upHist = new Float32Array(this.upBranchLen - 1);
  }

  reset(): void {
    this.dnHist.fill(0);
    this.upHist.fill(0);
  }

  /** Децимация 48 кГц -> 16 кГц (длина входа должна быть кратна 3). */
  downsample3x(input48k: Float32Array): Float32Array {
    const outLen = Math.floor(input48k.length / 3);
    const out = new Float32Array(outLen);
    const histLen = this.dnHist.length;
    const taps = this.dnTaps;
    const nTaps = taps.length;
    const buf = new Float32Array(histLen + input48k.length);
    buf.set(this.dnHist, 0);
    buf.set(input48k, histLen);
    this.dnHist.set(buf.subarray(buf.length - histLen));

    for (let i = 0; i < outLen; i++) {
      const base = i * 3;
      let acc = 0;
      for (let t = 0; t < nTaps; t++) {
        acc += buf[base + t] * taps[t];
      }
      out[i] = acc;
    }
    return out;
  }

  /** Интерполяция 16 кГц -> 48 кГц (ровно 3 * input16k.length отсчётов). */
  upsample3x(input16k: Float32Array): Float32Array {
    const n = input16k.length;
    const out = new Float32Array(n * 3);
    const histLen = this.upHist.length;
    const len = this.upBranchLen;
    const [b0, b1, b2] = this.upBranches;

    const buf = new Float32Array(histLen + n);
    buf.set(this.upHist, 0);
    buf.set(input16k, histLen);
    this.upHist.set(buf.subarray(buf.length - histLen));

    for (let i = 0; i < n; i++) {
      let y0 = 0;
      let y1 = 0;
      let y2 = 0;
      for (let k = 0; k < len; k++) {
        const s = buf[i + len - 1 - k];
        y0 += s * b0[k];
        y1 += s * b1[k];
        y2 += s * b2[k];
      }
      out[i * 3] = y0;
      out[i * 3 + 1] = y1;
      out[i * 3 + 2] = y2;
    }
    return out;
  }
}

/**
 * Потоковый универсальный sinc-ресемплер (например, для 44.1 кГц <-> 16 кГц).
 * Поддерживает состояние фазы и хвост фильтра между чанками без щелчков на границах.
 */
export class StreamingSincResampler {
  private readonly ratio: number; // inSr / outSr
  private readonly cutoff: number;
  private readonly halfLen: number;
  private readonly beta = 6.0;
  private readonly invI0: number;
  private hist: Float32Array;
  private phase = 0;

  constructor(
    readonly inSampleRate: number,
    readonly outSampleRate: number,
    halfLobes = 8,
  ) {
    this.ratio = inSampleRate / outSampleRate;
    this.cutoff = this.ratio > 1 ? 0.9 / this.ratio : 0.95;
    // Расширяем окно при понижении частоты дискретизации для подавления алиасинга
    this.halfLen = Math.ceil(halfLobes * Math.max(1, this.ratio));
    this.invI0 = 1 / besselI0(this.beta);
    this.hist = new Float32Array(this.halfLen * 2);
  }

  get groupDelayMs(): number {
    return (this.halfLen / this.inSampleRate) * 1000;
  }

  reset(): void {
    this.hist.fill(0);
    this.phase = 0;
  }

  process(input: Float32Array): Float32Array {
    if (this.inSampleRate === this.outSampleRate) {
      return input.slice();
    }
    const histLen = this.hist.length;
    const buf = new Float32Array(histLen + input.length);
    buf.set(this.hist, 0);
    buf.set(input, histLen);

    const maxCenter = buf.length - this.halfLen - 1;
    const startCenter = this.halfLen + this.phase;
    const count = startCenter <= maxCenter ? Math.floor((maxCenter - startCenter) / this.ratio) + 1 : 0;
    const out = new Float32Array(Math.max(0, count));

    let pos = startCenter;
    const h = this.halfLen;
    const cut = this.cutoff;
    for (let i = 0; i < count; i++) {
      const centerIdx = Math.floor(pos);
      const frac = pos - centerIdx;
      let acc = 0;
      let norm = 0;
      for (let k = -h + 1; k <= h; k++) {
        const d = k - frac;
        const x = d / h;
        if (Math.abs(x) >= 1) continue;
        const win = besselI0(this.beta * Math.sqrt(1 - x * x)) * this.invI0;
        const arg = Math.PI * cut * d;
        const sinc = Math.abs(arg) < 1e-8 ? cut : (Math.sin(arg) / arg) * cut;
        const w = sinc * win;
        acc += buf[centerIdx + k] * w;
        norm += w;
      }
      out[i] = norm > 1e-9 ? acc / norm : 0;
      pos += this.ratio;
    }

    // Сохраняем дробную фазу и хвост буфера
    const consumed = Math.max(0, buf.length - histLen);
    this.phase = pos - this.halfLen - consumed;
    if (this.phase < 0) this.phase = 0;
    this.hist.set(buf.subarray(buf.length - histLen));
    return out;
  }
}

/**
 * Удобная обёртка двунаправленного потокового ресемплера (deviceSr <-> modelSr).
 * Автоматически выбирает быстрый Polyphase3xResampler для 48 кГц <-> 16 кГц и нулевую задержку при совпадении частот.
 */
export class BidirectionalResampler {
  private readonly poly3?: Polyphase3xResampler;
  private readonly toModelSinc?: StreamingSincResampler;
  private readonly toDeviceSinc?: StreamingSincResampler;

  constructor(
    readonly deviceSr: number,
    readonly modelSr: number,
  ) {
    if (deviceSr === modelSr) return;
    if (deviceSr === 48000 && modelSr === 16000) {
      this.poly3 = new Polyphase3xResampler();
    } else {
      this.toModelSinc = new StreamingSincResampler(deviceSr, modelSr);
      this.toDeviceSinc = new StreamingSincResampler(modelSr, deviceSr);
    }
  }

  /** Суммарная групповая задержка туда и обратно (мс). */
  get roundTripDelayMs(): number {
    if (this.deviceSr === this.modelSr) return 0;
    if (this.poly3) return Polyphase3xResampler.ONE_WAY_DELAY_MS * 2;
    return (this.toModelSinc?.groupDelayMs ?? 0) + (this.toDeviceSinc?.groupDelayMs ?? 0);
  }

  reset(): void {
    this.poly3?.reset();
    this.toModelSinc?.reset();
    this.toDeviceSinc?.reset();
  }

  toModel(input: Float32Array): Float32Array {
    if (this.deviceSr === this.modelSr) return input;
    if (this.poly3) return this.poly3.downsample3x(input);
    return this.toModelSinc!.process(input);
  }

  toDevice(input: Float32Array): Float32Array {
    if (this.deviceSr === this.modelSr) return input;
    if (this.poly3) return this.poly3.upsample3x(input);
    return this.toDeviceSinc!.process(input);
  }
}
