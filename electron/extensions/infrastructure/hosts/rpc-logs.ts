import type { RpcEnvelope, RpcLogEntry, RpcLogLevel } from '../../domain/rpc-protocol';
import type { RpcBrokerOptions, RpcBrokerEvent, RpcTimers } from './rpc-transport';

interface LogBudget {
  windowStart: number;
  count: number;
  /** True once the "rate exceeded" line was emitted for this window. */
  reported: boolean;
}

const LOG_LEVELS: readonly RpcLogLevel[] = ['debug', 'info', 'warn', 'error'];

export class RpcLogBuffer {
  private readonly logBudgets = new Map<string, LogBudget>();
  private logBuffer: RpcLogEntry[] = [];
  private logFlushTimer: unknown = null;
  private nextBudgetSweep = 0;

  constructor(
    private timers: RpcTimers,
    private options: Pick<RpcBrokerOptions, 'logRateLimitPerSecond' | 'logFlushIntervalMs'>,
    private emit: (event: RpcBrokerEvent) => void,
  ) {}

  // ── Log backpressure (design §3.4) ────────────────────────────────────

  buffer(envelope: RpcEnvelope): void {
    const extensionId = envelope.extensionId ?? null;
    const budget = this.consumeLogBudget(extensionId);
    if (budget === 'exceeded' || this.logBuffer.length >= 1024) {
      this.emit({ type: 'dropped', reason: 'log-rate-exceeded', method: envelope.method });
      return;
    }
    const now = this.timers.now();
    const entry: RpcLogEntry = budget === 'first-over-limit'
      ? {
        extensionId,
        level: 'warn',
        message: `log rate exceeded (${this.logRateLimit()} líneas/s)`,
        at: now,
      }
      : { extensionId, level: readLevel(envelope.payload), message: readMessage(envelope.payload).slice(0, 4096), at: now };

    this.logBuffer.push(entry);
    if (this.logFlushTimer === null) {
      this.logFlushTimer = this.timers.setTimer(
        () => this.flush(),
        this.options.logFlushIntervalMs ?? 100,
      );
    }
  }

  private logRateLimit(): number {
    return this.options.logRateLimitPerSecond ?? 200;
  }

  /**
   * Rolling one-second window per extension. The line that crosses the limit
   * becomes the single "rate exceeded" notice; the rest of the window is
   * dropped, so a `console.log` loop cannot flood broker, UI and disk.
   */
  private consumeLogBudget(extensionId: string | null): 'ok' | 'first-over-limit' | 'exceeded' {
    // Limit the number of per-owner buckets. Overflow owners share one.
    const now = this.timers.now();
    if (now >= this.nextBudgetSweep) {
      for (const [owner, budget] of this.logBudgets) {
        if (now - budget.windowStart >= 1_000) this.logBudgets.delete(owner);
      }
      this.nextBudgetSweep = now + 1_000;
    }
    const key = this.logBudgets.size >= 512 && !this.logBudgets.has(extensionId ?? '') ? '' : extensionId ?? '';
    const budget = this.logBudgets.get(key);
    if (!budget || now - budget.windowStart >= 1_000) {
      this.logBudgets.set(key, { windowStart: now, count: 1, reported: false });
      return 'ok';
    }
    budget.count += 1;
    if (budget.count <= this.logRateLimit()) return 'ok';
    if (budget.reported) return 'exceeded';
    budget.reported = true;
    return 'first-over-limit';
  }

  flush(): void {
    if (this.logFlushTimer !== null) {
      this.timers.clearTimer(this.logFlushTimer);
      this.logFlushTimer = null;
    }
    if (this.logBuffer.length === 0) return;
    const entries = this.logBuffer;
    this.logBuffer = [];
    this.emit({ type: 'logs', entries });
  }
}

function readLevel(payload: unknown): RpcLogLevel {
  const level = (payload as { level?: string })?.level;
  return LOG_LEVELS.includes(level as RpcLogLevel) ? (level as RpcLogLevel) : 'info';
}

function readMessage(payload: unknown): string {
  const message = (payload as { message?: string })?.message;
  if (typeof message === 'string') return message;
  return typeof payload === 'string' ? payload : '';
}
