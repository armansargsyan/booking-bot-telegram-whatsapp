/**
 * Domain errors. The HTTP exception filter (admin API, #10) maps
 * EntityNotFoundError to 404 and InvalidDataError to 400; the chat engine
 * turns them into a friendly reply. Anything else is a 500.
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
