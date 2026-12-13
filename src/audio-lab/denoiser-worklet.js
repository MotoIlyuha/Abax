/**
 * AudioWorkletProcessor для экспериментального стенда шумоподавления Abax.
 *
 * Подаётся как отдельный файл с того же origin ('self'), чтобы соблюдать строгую CSP
 * без 'unsafe-inline' и без ослабления script-src (Chromium проверяет AudioWorklet по script-src).
 *
 * Инварианты реального времени:
 * - В process() не выполняется никакой нейросетевой inference.
 * - Обмен аудиочанками с Dedicated Worker идёт напрямую через выделенный MessagePort, минуя main thread.
 * - Входной и выходной буферы строго ограничены; при отставании Worker старые блоки отбрасываются
 *   с учётом в счётчиках droppedInputBlocks / underrunBlocks, что исключает накопление задержки.
 */

class BoundedRing {
  constructor(capacity) {
    this.capacity = capacity;
    this.buf = new Float32Array(capacity);
    this.r = 0;
    this.w = 0;
    this.count = 0;
    this.droppedSamples = 0;
    this.underruns = 0;
  }

  clear() {
    this.r = 0;
    this.w = 0;
    this.count = 0;
  }

  push(src) {
    const len = src.length;
    if (len === 0) return 0;
    let dropped = 0;
    if (len >= this.capacity) {
      dropped = this.count + (len - this.capacity);
      this.droppedSamples += dropped;
      this.buf.set(src.subarray(len - this.capacity), 0);
      this.r = 0;
      this.w = 0;
      this.count = this.capacity;
      return dropped;
    }
    const overflow = this.count + len - this.capacity;
    if (overflow > 0) {
      this.r = (this.r + overflow) % this.capacity;
      this.count -= overflow;
      this.droppedSamples += overflow;
      dropped = overflow;
    }
    const first = Math.min(len, this.capacity - this.w);
    this.buf.set(src.subarray(0, first), this.w);
    const rest = len - first;
    if (rest > 0) this.buf.set(src.subarray(first), 0);
    this.w = (this.w + len) % this.capacity;
    this.count += len;
    return dropped;
  }

  pull(dst) {
    const need = dst.length;
    if (this.count < need) {
      this.underruns += 1;
      const avail = this.count;
      this._read(dst, avail);
      dst.fill(0, avail);
      return false;
    }
    this._read(dst, need);
    return true;
  }

  trimTo(maxSamples) {
    if (this.count <= maxSamples) return 0;
    const drop = this.count - maxSamples;
    this.r = (this.r + drop) % this.capacity;
    this.count -= drop;
    this.droppedSamples += drop;
    return drop;
  }

  _read(dst, n) {
    if (n <= 0) return;
    const first = Math.min(n, this.capacity - this.r);
    dst.set(this.buf.subarray(this.r, this.r + first), 0);
    const rest = n - first;
    if (rest > 0) dst.set(this.buf.subarray(0, rest), first);
    this.r = (this.r + n) % this.capacity;
    this.count -= n;
  }
}

class NeuralDenoiserWorkletProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const sr = sampleRate || 48000;
    const initChunkMs = options?.processorOptions?.chunkMs || 20;

    this.mode = 'bypass'; // 'bypass' | 'neural'
    this.workerPort = null;
    this.chunkSamples = Math.max(128, Math.round((sr * initChunkMs) / 1000));
    this.maxInFlight = 2;
    this.inFlight = 0;

    this.inAcc = new Float32Array(this.chunkSamples);
    this.inPos = 0;
    this.outRing = new BoundedRing(Math.max(this.chunkSamples * 3, Math.round(sr * 0.25)));
    this.maxOutBufferSamples = this.chunkSamples * 2;
    this.outputPrimed = false;

    this.droppedInputBlocks = 0;
    this.underrunBlocks = 0;
    this.processedBlocks = 0;
    this.meterSumSq = 0;
    this.meterPeak = 0;
    this.meterSamples = 0;
    this.meterIntervalSamples = Math.round(sr * 0.08);
    this.seq = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'attach-worker' && event.ports && event.ports[0]) {
        this.attachWorkerPort(event.ports[0]);
      } else if (msg.type === 'config') {
        if (typeof msg.mode === 'string') {
          this.mode = msg.mode;
          if (this.mode === 'bypass') {
            this.outRing.clear();
            this.inPos = 0;
            this.outputPrimed = false;
          }
        }
        if (typeof msg.chunkMs === 'number' && msg.chunkMs > 0) {
          this.updateChunkSize(msg.chunkMs);
        }
        if (typeof msg.maxInFlight === 'number' && msg.maxInFlight >= 1) {
          this.maxInFlight = Math.min(4, Math.floor(msg.maxInFlight));
        }
      } else if (msg.type === 'reset') {
        this.inPos = 0;
        this.inFlight = 0;
        this.outputPrimed = false;
        this.outRing.clear();
        this.droppedInputBlocks = 0;
        this.underrunBlocks = 0;
        this.processedBlocks = 0;
        this.outRing.droppedSamples = 0;
        this.outRing.underruns = 0;
      }
    };
  }

  updateChunkSize(chunkMs) {
    const sr = sampleRate || 48000;
    const nextSamples = Math.max(128, Math.round((sr * chunkMs) / 1000));
    if (nextSamples === this.chunkSamples) return;
    this.chunkSamples = nextSamples;
    this.inAcc = new Float32Array(this.chunkSamples);
    this.inPos = 0;
    this.outputPrimed = false;
    this.outRing = new BoundedRing(Math.max(this.chunkSamples * 3, Math.round(sr * 0.25)));
    this.maxOutBufferSamples = this.chunkSamples * 2;
  }

  attachWorkerPort(port) {
    if (this.workerPort) this.workerPort.onmessage = null;
    this.workerPort = port;
    this.workerPort.onmessage = (event) => {
      const msg = event.data;
      if (!msg || msg.type !== 'audio-out') return;
      if (this.inFlight > 0) this.inFlight--;
      const samples = msg.samples;
      if (samples instanceof Float32Array && samples.length > 0 && this.mode === 'neural') {
        this.outRing.push(samples);
        // Защита от дрейфа задержки: не позволяем выходному буферу расти выше 2 чанков
        this.outRing.trimTo(this.maxOutBufferSamples);
        this.processedBlocks++;
        if (!this.outputPrimed && this.outRing.count >= this.chunkSamples) {
          this.outputPrimed = true;
        }
      }
    };
  }

  process(inputs, outputs) {
    const inputChannel = inputs[0]?.[0];
    const outputChannel = outputs[0]?.[0];
    if (!outputChannel) return true;

    const frameLen = outputChannel.length;
    if (!inputChannel) {
      outputChannel.fill(0);
      return true;
    }

    // Считаем уровень входного сигнала (RMS + пик) для индикатора
    for (let i = 0; i < frameLen; i++) {
      const s = inputChannel[i];
      this.meterSumSq += s * s;
      const a = s < 0 ? -s : s;
      if (a > this.meterPeak) this.meterPeak = a;
    }
    this.meterSamples += frameLen;

    if (this.mode !== 'neural' || !this.workerPort) {
      outputChannel.set(inputChannel);
    } else {
      // Накапливаем вход до chunkSamples и отправляем в Worker без блокировки
      let offset = 0;
      while (offset < frameLen) {
        const take = Math.min(frameLen - offset, this.chunkSamples - this.inPos);
        this.inAcc.set(inputChannel.subarray(offset, offset + take), this.inPos);
        this.inPos += take;
        offset += take;

        if (this.inPos === this.chunkSamples) {
          this.inPos = 0;
          if (this.inFlight >= this.maxInFlight) {
            // Защита от накопления задержки: Worker не успевает -> пропускаем чанк
            this.droppedInputBlocks++;
          } else {
            const payload = new Float32Array(this.chunkSamples);
            payload.set(this.inAcc);
            this.inFlight++;
            this.workerPort.postMessage(
              { type: 'audio-in', seq: ++this.seq, samples: payload },
              [payload.buffer],
            );
          }
        }
      }

      if (!this.outputPrimed) {
        outputChannel.fill(0);
      } else {
        const ok = this.outRing.pull(outputChannel);
        if (!ok) {
          this.underrunBlocks++;
        }
      }
    }

    if (this.meterSamples >= this.meterIntervalSamples) {
      const rms = Math.sqrt(this.meterSumSq / this.meterSamples);
      const queueMs = (this.outRing.count / (sampleRate || 48000)) * 1000;
      this.port.postMessage({
        type: 'telemetry',
        rms,
        peak: this.meterPeak,
        inFlight: this.inFlight,
        queueMs,
        droppedInputBlocks: this.droppedInputBlocks,
        underrunBlocks: this.underrunBlocks,
        droppedOutputSamples: this.outRing.droppedSamples,
        processedBlocks: this.processedBlocks,
      });
      this.meterSumSq = 0;
      this.meterPeak = 0;
      this.meterSamples = 0;
    }

    return true;
  }
}

registerProcessor('abax-neural-denoiser', NeuralDenoiserWorkletProcessor);
