import { Clock } from './clock.js';

/**
 * A clock for tests. By default it follows real time, so code that relies on time moving forward (ordering by
 * timestamp) still works; `set()` and `advance()` move it, and it keeps running from there. `freeze()` stops it.
 *
 *   const clock = new TestClock();
 *   Test.createTestingModule({ imports: [AppModule] }).overrideProvider(Clock).useValue(clock)
 *   clock.set('2026-12-31T23:59:00Z'); ... clock.advance(61_000); ... clock.reset();
 */
export class TestClock extends Clock {
  private offsetMs = 0;
  private frozenAt?: number;

  now(): Date {
    return new Date(this.frozenAt ?? Date.now() + this.offsetMs);
  }

  /** Jumps to `time`; the clock keeps running from there (stays frozen if it was). */
  set(time: Date | string): this {
    const target = new Date(time).getTime();
    if (this.frozenAt !== undefined) this.frozenAt = target;
    else this.offsetMs = target - Date.now();
    return this;
  }

  advance(ms: number): this {
    if (this.frozenAt !== undefined) this.frozenAt += ms;
    else this.offsetMs += ms;
    return this;
  }

  /** Stops the clock at `time` (default: the current reading). */
  freeze(time?: Date | string): this {
    this.frozenAt =
      time === undefined ? this.now().getTime() : new Date(time).getTime();
    return this;
  }

  /** Back to real time. */
  reset(): this {
    this.offsetMs = 0;
    this.frozenAt = undefined;
    return this;
  }
}
