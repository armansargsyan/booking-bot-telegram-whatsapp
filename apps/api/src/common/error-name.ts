/**
 * Only an error's class name, for logs where the error itself could carry
 * secrets (e.g. Bot API errors whose details include the token in the URL).
 */
export const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : 'error';
