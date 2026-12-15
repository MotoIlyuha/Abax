import type { CallErrorCode, CallReconnectEvent } from './types';

export interface ReconnectPolicyOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  totalBudgetMs?: number;
  maxHistory?: number;
  now?: () => number;
  random?: () => number;
}

const FATAL_CODES: ReadonlySet<CallErrorCode> = new Set([
  'calls-disabled',
  'auth-required',
  'calls-not-allowed',
  'media-not-configured',
  'call-not-found',
  'call-ended',
  'call-access-denied',
  'call-entry-locked',
  'call-admission-required',
  'call-admission-rejected',
  'call-full',
  'host-ended',
  'duplicate-identity',
  'reconnect-exhausted',
]);

export function isFatalCallErrorCode(code: CallErrorCode): boolean {
  return FATAL_CODES.has(code);
}

export class ReconnectPolicy {
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly totalBudgetMs: number;
  private readonly maxHistory: number;
  private readonly now: () => number;
  private readonly random: () => number;

  private attempt = 0;
  private cycleStartedAt: number | null = null;
  private events: CallReconnectEvent[] = [];

  constructor(opts: ReconnectPolicyOptions = {}) {
    this.maxAttempts = opts.maxAttempts ?? 5;
    this.baseDelayMs = opts.baseDelayMs ?? 800;
    this.maxDelayMs = opts.maxDelayMs ?? 12_000;
    this.totalBudgetMs = opts.totalBudgetMs ?? 60_000;
    this.maxHistory = opts.maxHistory ?? 30;
    this.now = opts.now ?? (() => Date.now());
    this.random = opts.random ?? (() => Math.random());
  }

  nextDelay(code: CallErrorCode, reason: string): number | null {
    if (isFatalCallErrorCode(code)) {
      this.pushEvent({ timestamp: this.now(), attempt: this.attempt, reason, outcome: 'aborted' });
      return null;
    }
    const t = this.now();
    if (this.cycleStartedAt === null) this.cycleStartedAt = t;
    const elapsed = t - this.cycleStartedAt;
    if (this.attempt >= this.maxAttempts || elapsed >= this.totalBudgetMs) {
      this.pushEvent({ timestamp: t, attempt: this.attempt, reason, outcome: 'failed' });
      return null;
    }
    this.attempt++;
    const raw = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** (this.attempt - 1));
    const jitter = Math.floor(raw * 0.2 * this.random());
    const delay = Math.min(this.maxDelayMs, raw + jitter);
    this.pushEvent({ timestamp: t, attempt: this.attempt, reason, outcome: 'scheduled' });
    return delay;
  }

  recordExternalEvent(event: Omit<CallReconnectEvent, 'timestamp'> & { timestamp?: number }): void {
    this.pushEvent({
      timestamp: event.timestamp ?? this.now(),
      attempt: event.attempt,
      reason: event.reason,
      outcome: event.outcome,
    });
  }

  markRecovered(): void {
    if (this.attempt > 0 || this.cycleStartedAt !== null) {
      this.pushEvent({ timestamp: this.now(), attempt: this.attempt, reason: 'recovered', outcome: 'reconnected' });
    }
    this.attempt = 0;
    this.cycleStartedAt = null;
  }

  resetCycle(): void {
    this.attempt = 0;
    this.cycleStartedAt = null;
  }

  clearAll(): void {
    this.resetCycle();
    this.events = [];
  }

  getAttempts(): number {
    return this.attempt;
  }

  getEvents(): CallReconnectEvent[] {
    return [...this.events];
  }

  private pushEvent(ev: CallReconnectEvent): void {
    this.events.push(ev);
    if (this.events.length > this.maxHistory) {
      this.events = this.events.slice(-this.maxHistory);
    }
  }
}
