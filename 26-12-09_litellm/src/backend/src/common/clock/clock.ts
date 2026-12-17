import { Injectable } from '@nestjs/common';

/**
 * The application's only source of the current time. Inject it instead of calling `new Date()` or `Date.now()`, and
 * pass `clock.now()` into SQL as a parameter instead of calling `now()` there, so every decision uses one clock and
 * tests can move it (`TestClock`).
 *
 * An abstract class rather than an interface: it is also the injection token (`constructor(private clock: Clock)`).
 * Delays (`setTimeout`, `setInterval`) are not time readings and stay as they are.
 */
export abstract class Clock {
  abstract now(): Date;
}

@Injectable()
export class SystemClock extends Clock {
  now(): Date {
    return new Date();
  }
}
