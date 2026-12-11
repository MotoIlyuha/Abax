/**
 * Сборщик скользящей статистики производительности обработки аудиочанков (среднее, макс, P50/P95/P99, RTF).
 */

export interface ChunkTimingSummary {
  count: number;
  lastMs: number;
  meanMs: number;
  maxMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  rtf: number;
}

export class RollingChunkStats {
  private readonly ring: Float64Array;
  private idx = 0;
  private filled = 0;
  private totalCount = 0;
  private overallMax = 0;
  private last = 0;

  constructor(private readonly windowSize = 512) {
    this.ring = new Float64Array(windowSize);
  }

  reset(): void {
    this.idx = 0;
    this.filled = 0;
    this.totalCount = 0;
    this.overallMax = 0;
    this.last = 0;
  }

  record(ms: number): void {
    this.last = ms;
    this.ring[this.idx] = ms;
    this.idx = (this.idx + 1) % this.windowSize;
    if (this.filled < this.windowSize) this.filled++;
    this.totalCount++;
    if (ms > this.overallMax) this.overallMax = ms;
  }

  summarize(chunkDurationMs: number): ChunkTimingSummary {
    if (this.filled === 0) {
      return {
        count: 0,
        lastMs: 0,
        meanMs: 0,
        maxMs: 0,
        p50Ms: 0,
        p95Ms: 0,
        p99Ms: 0,
        rtf: 0,
      };
    }

    const sorted = Array.from(this.ring.subarray(0, this.filled)).sort((a, b) => a - b);
    let sum = 0;
    for (let i = 0; i < sorted.length; i++) sum += sorted[i];
    const meanMs = sum / sorted.length;

    const pct = (p: number) => {
      const pos = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
      return sorted[pos];
    };

    return {
      count: this.totalCount,
      lastMs: this.last,
      meanMs,
      maxMs: this.overallMax,
      p50Ms: pct(0.5),
      p95Ms: pct(0.95),
      p99Ms: pct(0.99),
      rtf: chunkDurationMs > 0 ? meanMs / chunkDurationMs : 0,
    };
  }
}
