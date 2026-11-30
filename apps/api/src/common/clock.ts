import { Injectable } from '@nestjs/common';

/**
 * The current time. Services read it from here, so lead time and horizon
 * never depend on a caller's idea of "now"; tests pass a fixed clock.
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

/** A clock that always says `at` (tests). */
export class FixedClock extends Clock {
  constructor(private at: Date) {
    super();
  }

  now(): Date {
    return new Date(this.at);
  }

  set(at: Date): void {
    this.at = at;
  }
}
