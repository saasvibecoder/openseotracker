/**
 * Central provider concurrency limiter.
 *
 * All provider calls acquire a slot here, so user requests and queue
 * consumers never open unrestricted parallel connections to the provider.
 * Also enforces a minimum interval between provider call starts.
 */

export class ProviderConcurrencyLimiter {
  private active = 0;
  private lastStart = 0;
  private readonly queue: (() => void)[] = [];

  constructor(
    private readonly maxConcurrent: number = 4,
    private readonly minIntervalMs: number = 100,
  ) {}

  async acquire(): Promise<void> {
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active += 1;

    const now = Date.now();
    const wait = this.lastStart + this.minIntervalMs - now;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    this.lastStart = Date.now();
  }

  release(): void {
    this.active -= 1;
    const next = this.queue.shift();
    if (next) next();
  }

  get inFlight(): number {
    return this.active;
  }
}
