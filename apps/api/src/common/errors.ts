/**
 * Domain errors. The HTTP exception filter (admin API, #10) maps
 * EntityNotFoundError to 404, InvalidDataError to 400, and
 * SlotUnavailableError / ConflictError to 409; the chat engine turns them
 * into a friendly reply. Anything else is a 500.
 */

/** A document the caller referred to doesn't exist. */
export class EntityNotFoundError extends Error {
  constructor(entity: string, id: string) {
    super(`${entity} ${id} not found`);
    this.name = 'EntityNotFoundError';
  }
}

/**
 * Data that breaks a domain invariant, or an id that isn't a safe document
 * id. (Shared validators throw RangeError; callers wrap those.)
 */
export class InvalidDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidDataError';
  }
}

/**
 * The requested slot can't be booked: it isn't in the current availability
 * (`not_available`) or someone else got it first (`taken`). The bot answers
 * with fresh slots.
 */
export class SlotUnavailableError extends Error {
  constructor(readonly reason: 'not_available' | 'taken') {
    super(`slot ${reason === 'taken' ? 'already taken' : 'not available'}`);
    this.name = 'SlotUnavailableError';
  }
}

/**
 * The data changed while we were writing (a concurrent edit, or contention
 * that outlasted the transaction retries). Safe to retry from a fresh read.
 */
export class ConflictError extends Error {
  constructor(message = 'the data changed meanwhile, try again') {
    super(message);
    this.name = 'ConflictError';
  }
}
