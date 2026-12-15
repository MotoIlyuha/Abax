/**
 * Смешанно-основное БПФ (radix-2 / radix-3 / radix-5) для вещественных сигналов (RFFT / IRFFT)
 * и окно Vorbis, точно совпадающее с DPDFNet / Fast-DPDFNet.
 *
 * Поддерживает длины вида 2^a * 3^b * 5^c, включая n_fft = 320 (16 кГц) и n_fft = 960 (48 кГц).
 */

/** Строит окно Vorbis длиной winLen (удовлетворяет COLA при перекрытии 50%: w[n]^2 + w[n+H]^2 = 1). */
export function makeVorbisWindow(winLen: number): Float32Array {
  const win = new Float32Array(winLen);
  const invN = 1 / winLen;
  for (let i = 0; i < winLen; i++) {
    const s = Math.sin(Math.PI * (i + 0.5) * invN);
    win[i] = Math.sin(0.5 * Math.PI * s * s);
  }
  return win;
}

/** Разлагает N на множители 2, 3, 5; выбрасывает ошибку, если остаются другие простые множители. */
function factorRadix235(n: number): number[] {
  const factors: number[] = [];
  let rem = n;
  for (const r of [5, 3, 2]) {
    while (rem % r === 0) {
      factors.push(r);
      rem /= r;
    }
  }
  if (rem !== 1) {
    throw new Error(`Длина FFT ${n} не раскладывается на множители 2, 3 и 5`);
  }
  return factors;
}

/**
 * Многорадикальное комплексное БПФ (алгоритм Стокхэма, без бит-реверса).
 * Предварительно вычисляет таблицы sin/cos и переиспользует рабочие буферы без аллокаций на кадр.
 */
export class RealFft {
  readonly size: number;
  readonly bins: number;

  private readonly factors: number[];
  private readonly cosFwd: Float64Array[];
  private readonly sinFwd: Float64Array[];
  private readonly cosInv: Float64Array[];
  private readonly sinInv: Float64Array[];
  private readonly aRe: Float64Array;
  private readonly aIm: Float64Array;
  private readonly bRe: Float64Array;
  private readonly bIm: Float64Array;

  constructor(size: number) {
    if (!Number.isInteger(size) || size < 2 || size % 2 !== 0) {
      throw new Error(`Ожидается чётный размер FFT >= 2, получено: ${size}`);
    }
    this.size = size;
    this.bins = (size >> 1) + 1;
    this.factors = factorRadix235(size);
    this.aRe = new Float64Array(size);
    this.aIm = new Float64Array(size);
    this.bRe = new Float64Array(size);
    this.bIm = new Float64Array(size);

    this.cosFwd = [];
    this.sinFwd = [];
    this.cosInv = [];
    this.sinInv = [];

    let m = 1;
    for (const r of this.factors) {
      const mNext = m * r;
      const count = m * (r - 1);
      const cf = new Float64Array(count);
      const sf = new Float64Array(count);
      const ci = new Float64Array(count);
      const si = new Float64Array(count);
      for (let j = 0; j < m; j++) {
        for (let k = 1; k < r; k++) {
          const angle = (2 * Math.PI * j * k) / mNext;
          const idx = j * (r - 1) + (k - 1);
          const c = Math.cos(angle);
          const s = Math.sin(angle);
          cf[idx] = c;
          sf[idx] = -s;
          ci[idx] = c;
          si[idx] = s;
        }
      }
      this.cosFwd.push(cf);
      this.sinFwd.push(sf);
      this.cosInv.push(ci);
      this.sinInv.push(si);
      m = mNext;
    }
  }

  /**
   * Прямое вещественное БПФ: input[0..size-1] -> outReIm[0..2*bins-1] (чередование Re, Im).
   */
  rfft(input: Float32Array, outReIm: Float32Array, inputOffset = 0, outOffset = 0): void {
    const n = this.size;
    for (let i = 0; i < n; i++) {
      this.aRe[i] = input[inputOffset + i];
      this.aIm[i] = 0;
    }
    const [resRe, resIm] = this.transform(false);
    const bins = this.bins;
    for (let k = 0; k < bins; k++) {
      outReIm[outOffset + k * 2] = resRe[k];
      outReIm[outOffset + k * 2 + 1] = resIm[k];
    }
  }

  /**
   * Обратное вещественное БПФ с нормировкой 1/N (как np.fft.irfft).
   * inReIm[0..2*bins-1] -> out[0..size-1].
   */
  irfft(inReIm: Float32Array, out: Float32Array, inOffset = 0, outOffset = 0): void {
    const n = this.size;
    const bins = this.bins;
    this.aRe[0] = inReIm[inOffset];
    this.aIm[0] = 0;
    const nyquist = bins - 1;
    this.aRe[nyquist] = inReIm[inOffset + nyquist * 2];
    this.aIm[nyquist] = 0;
    for (let k = 1; k < nyquist; k++) {
      const re = inReIm[inOffset + k * 2];
      const im = inReIm[inOffset + k * 2 + 1];
      this.aRe[k] = re;
      this.aIm[k] = im;
      this.aRe[n - k] = re;
      this.aIm[n - k] = -im;
    }
    const [resRe] = this.transform(true);
    const scale = 1 / n;
    for (let i = 0; i < n; i++) {
      out[outOffset + i] = resRe[i] * scale;
    }
  }

  private transform(inverse: boolean): [Float64Array, Float64Array] {
    const n = this.size;
    let inRe = this.aRe;
    let inIm = this.aIm;
    let outRe = this.bRe;
    let outIm = this.bIm;

    const sign = inverse ? 1 : -1;
    const c3 = -0.5;
    const s3 = sign * 0.8660254037844386; // sin(2*pi/3)
    const c5a = 0.30901699437494745; // cos(2*pi/5)
    const s5a = sign * 0.9510565162951535; // sin(2*pi/5)
    const c5b = -0.8090169943749473; // cos(4*pi/5)
    const s5b = sign * 0.5877852522924731; // sin(4*pi/5)

    const cosTables = inverse ? this.cosInv : this.cosFwd;
    const sinTables = inverse ? this.sinInv : this.sinFwd;

    let m = 1;
    for (let stage = 0; stage < this.factors.length; stage++) {
      const r = this.factors[stage];
      const l = n / (m * r);
      const strideIn = l * m;
      const cosT = cosTables[stage];
      const sinT = sinTables[stage];

      if (r === 2) {
        for (let i = 0; i < l; i++) {
          const baseIn = i * m;
          const baseOut = i * 2 * m;
          for (let j = 0; j < m; j++) {
            const p0 = baseIn + j;
            const p1 = p0 + strideIn;
            const x0r = inRe[p0];
            const x0i = inIm[p0];
            const w1r = cosT[j];
            const w1i = sinT[j];
            const t1r = inRe[p1] * w1r - inIm[p1] * w1i;
            const t1i = inRe[p1] * w1i + inIm[p1] * w1r;

            const q0 = baseOut + j;
            outRe[q0] = x0r + t1r;
            outIm[q0] = x0i + t1i;
            outRe[q0 + m] = x0r - t1r;
            outIm[q0 + m] = x0i - t1i;
          }
        }
      } else if (r === 3) {
        for (let i = 0; i < l; i++) {
          const baseIn = i * m;
          const baseOut = i * 3 * m;
          for (let j = 0; j < m; j++) {
            const p0 = baseIn + j;
            const p1 = p0 + strideIn;
            const p2 = p1 + strideIn;
            const tw = j * 2;
            const x0r = inRe[p0];
            const x0i = inIm[p0];
            const t1r = inRe[p1] * cosT[tw] - inIm[p1] * sinT[tw];
            const t1i = inRe[p1] * sinT[tw] + inIm[p1] * cosT[tw];
            const t2r = inRe[p2] * cosT[tw + 1] - inIm[p2] * sinT[tw + 1];
            const t2i = inRe[p2] * sinT[tw + 1] + inIm[p2] * cosT[tw + 1];

            const sr = t1r + t2r;
            const si = t1i + t2i;
            const dr = t1r - t2r;
            const di = t1i - t2i;

            const mr = x0r + c3 * sr;
            const mi = x0i + c3 * si;
            const cr = -s3 * di;
            const ci = s3 * dr;

            const q0 = baseOut + j;
            outRe[q0] = x0r + sr;
            outIm[q0] = x0i + si;
            outRe[q0 + m] = mr + cr;
            outIm[q0 + m] = mi + ci;
            outRe[q0 + 2 * m] = mr - cr;
            outIm[q0 + 2 * m] = mi - ci;
          }
        }
      } else {
        // radix-5
        for (let i = 0; i < l; i++) {
          const baseIn = i * m;
          const baseOut = i * 5 * m;
          for (let j = 0; j < m; j++) {
            const p0 = baseIn + j;
            const p1 = p0 + strideIn;
            const p2 = p1 + strideIn;
            const p3 = p2 + strideIn;
            const p4 = p3 + strideIn;
            const tw = j * 4;

            const x0r = inRe[p0];
            const x0i = inIm[p0];
            const t1r = inRe[p1] * cosT[tw] - inIm[p1] * sinT[tw];
            const t1i = inRe[p1] * sinT[tw] + inIm[p1] * cosT[tw];
            const t2r = inRe[p2] * cosT[tw + 1] - inIm[p2] * sinT[tw + 1];
            const t2i = inRe[p2] * sinT[tw + 1] + inIm[p2] * cosT[tw + 1];
            const t3r = inRe[p3] * cosT[tw + 2] - inIm[p3] * sinT[tw + 2];
            const t3i = inRe[p3] * sinT[tw + 2] + inIm[p3] * cosT[tw + 2];
            const t4r = inRe[p4] * cosT[tw + 3] - inIm[p4] * sinT[tw + 3];
            const t4i = inRe[p4] * sinT[tw + 3] + inIm[p4] * cosT[tw + 3];

            const s14r = t1r + t4r;
            const s14i = t1i + t4i;
            const d14r = t1r - t4r;
            const d14i = t1i - t4i;
            const s23r = t2r + t3r;
            const s23i = t2i + t3i;
            const d23r = t2r - t3r;
            const d23i = t2i - t3i;

            const m1r = x0r + c5a * s14r + c5b * s23r;
            const m1i = x0i + c5a * s14i + c5b * s23i;
            const m2r = x0r + c5b * s14r + c5a * s23r;
            const m2i = x0i + c5b * s14i + c5a * s23i;

            const n1r = -(s5a * d14i + s5b * d23i);
            const n1i = s5a * d14r + s5b * d23r;
            const n2r = -(s5b * d14i - s5a * d23i);
            const n2i = s5b * d14r - s5a * d23r;

            const q0 = baseOut + j;
            outRe[q0] = x0r + s14r + s23r;
            outIm[q0] = x0i + s14i + s23i;
            outRe[q0 + m] = m1r + n1r;
            outIm[q0 + m] = m1i + n1i;
            outRe[q0 + 2 * m] = m2r + n2r;
            outIm[q0 + 2 * m] = m2i + n2i;
            outRe[q0 + 3 * m] = m2r - n2r;
            outIm[q0 + 3 * m] = m2i - n2i;
            outRe[q0 + 4 * m] = m1r - n1r;
            outIm[q0 + 4 * m] = m1i - n1i;
          }
        }
      }

      const tmpRe = inRe;
      const tmpIm = inIm;
      inRe = outRe;
      inIm = outIm;
      outRe = tmpRe;
      outIm = tmpIm;
      m *= r;
    }

    return [inRe, inIm];
  }
}
