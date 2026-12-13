/**
 * Ограниченный кольцевой аудиобуфер с защитой от накопления задержки (latency drift protection).
 * При переполнении отбрасывает наиболее старые отсчёты, чтобы задержка никогда не росла бесконтрольно.
 */
export class BoundedAudioRingBuffer {
  private readonly data: Float32Array;
  private readPos = 0;
  private writePos = 0;
  private count = 0;
  private droppedSamplesTotal = 0;
  private underrunReadsTotal = 0;

  constructor(readonly capacity: number) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new Error(`Некорректная ёмкость кольцевого буфера: ${capacity}`);
    }
    this.data = new Float32Array(capacity);
  }

  /** Текущее количество доступных для чтения отсчётов. */
  get available(): number {
    return this.count;
  }

  /** Суммарное количество отсчётов, сброшенных из-за переполнения. */
  get droppedSamples(): number {
    return this.droppedSamplesTotal;
  }

  /** Суммарное количество неполных чтений (underrun). */
  get underruns(): number {
    return this.underrunReadsTotal;
  }

  clear(): void {
    this.readPos = 0;
    this.writePos = 0;
    this.count = 0;
  }

  resetStats(): void {
    this.droppedSamplesTotal = 0;
    this.underrunReadsTotal = 0;
  }

  /**
   * Записывает отсчёты в буфер. Если запись превышает ёмкость, самые старые отсчёты отбрасываются
   * и учитываются в droppedSamples. Возвращает число сброшенных отсчётов на этом вызове.
   */
  push(samples: Float32Array): number {
    const len = samples.length;
    if (len === 0) return 0;

    let droppedNow = 0;
    if (len >= this.capacity) {
      // Вход длиннее всего буфера: оставляем только последние capacity отсчётов
      droppedNow = this.count + (len - this.capacity);
      this.droppedSamplesTotal += droppedNow;
      this.data.set(samples.subarray(len - this.capacity), 0);
      this.readPos = 0;
      this.writePos = 0;
      this.count = this.capacity;
      return droppedNow;
    }

    const overflow = this.count + len - this.capacity;
    if (overflow > 0) {
      this.readPos = (this.readPos + overflow) % this.capacity;
      this.count -= overflow;
      this.droppedSamplesTotal += overflow;
      droppedNow = overflow;
    }

    const firstPart = Math.min(len, this.capacity - this.writePos);
    this.data.set(samples.subarray(0, firstPart), this.writePos);
    const rest = len - firstPart;
    if (rest > 0) {
      this.data.set(samples.subarray(firstPart), 0);
    }
    this.writePos = (this.writePos + len) % this.capacity;
    this.count += len;
    return droppedNow;
  }

  /**
   * Считывает ровно out.length отсчётов. Если данных недостаточно, заполняет остаток нулями
   * и увеличивает счётчик underruns. Возвращает фактическое число прочитанных ненулевых отсчётов.
   */
  pull(out: Float32Array): number {
    const need = out.length;
    if (this.count < need) {
      this.underrunReadsTotal += 1;
      const avail = this.count;
      this.readRaw(out, avail);
      out.fill(0, avail);
      return avail;
    }
    this.readRaw(out, need);
    return need;
  }

  /**
   * Ограничивает глубину буфера сверху (отбрасывая самые старые отсчёты) для предотвращения дрейфа задержки.
   */
  trimTo(maxSamples: number): number {
    const limit = Math.max(0, Math.min(maxSamples, this.capacity));
    if (this.count <= limit) return 0;
    const drop = this.count - limit;
    this.readPos = (this.readPos + drop) % this.capacity;
    this.count -= drop;
    this.droppedSamplesTotal += drop;
    return drop;
  }

  private readRaw(out: Float32Array, n: number): void {
    if (n <= 0) return;
    const firstPart = Math.min(n, this.capacity - this.readPos);
    out.set(this.data.subarray(this.readPos, this.readPos + firstPart), 0);
    const rest = n - firstPart;
    if (rest > 0) {
      out.set(this.data.subarray(0, rest), firstPart);
    }
    this.readPos = (this.readPos + n) % this.capacity;
    this.count -= n;
  }
}
