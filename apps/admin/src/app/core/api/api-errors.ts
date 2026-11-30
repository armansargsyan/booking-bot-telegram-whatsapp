import { HttpErrorResponse } from '@angular/common/http';

/** What a failed save should say, in the words of the thing being saved. */
export interface SaveErrorCopy {
  /** e.g. "save the service" — completes "Couldn't …". */
  action: string;
  /** Shown for 404, e.g. "This service no longer exists." */
  notFound: string;
}

/** Field names in the api's validation issues, as the owner knows them. */
const FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  durationMin: 'Duration',
  price: 'Price',
  order: 'Position',
  active: 'Active',
  serviceIds: 'Services',
  intervals: 'Working hours',
  date: 'Date',
  staffId: 'Barber',
  reason: 'Reason',
};

/**
 * The api's reason for a failed request: the validation issues of a 400
 * (`{ issues: [{ path, message }] }` from ZodValidationPipe), or its
 * `message`. Never more than the api chose to say.
 */
export function apiErrorDetail(error: HttpErrorResponse): string | null {
  const body: unknown = error.error;
  if (!body || typeof body !== 'object') return null;
  if ('issues' in body && Array.isArray(body.issues)) {
    const issues = (body.issues as unknown[])
      .map((issue) => {
        if (!issue || typeof issue !== 'object') return null;
        const { path, message } = issue as {
          path?: unknown;
          message?: unknown;
        };
        if (typeof message !== 'string') return null;
        const field = typeof path === 'string' ? path.split('.')[0] : undefined;
        const label = field ? (FIELD_LABELS[field] ?? field) : null;
        return label ? `${label}: ${message}` : message;
      })
      .filter((issue): issue is string => !!issue);
    if (issues.length > 0) return issues.join('; ');
  }
  if ('message' in body) {
    const message = (body as { message: unknown }).message;
    if (typeof message === 'string') return message;
    if (Array.isArray(message)) return message.join(', ');
  }
  return null;
}

/** A message the owner can act on, for a failed create / update / delete. */
export function saveErrorMessage(error: unknown, copy: SaveErrorCopy): string {
  if (!(error instanceof HttpErrorResponse)) {
    return 'Something went wrong. Please try again.';
  }
  switch (error.status) {
    case 0:
      return "Can't reach the server. Check your connection and try again.";
    case 400: {
      const detail = apiErrorDetail(error);
      return detail
        ? `The server didn't accept this: ${detail}.`
        : "The server didn't accept this. Check the form and try again.";
    }
    case 401:
    case 403:
      return 'Your session has no access any more. Sign in again.';
    case 404:
      return copy.notFound;
    case 409:
      return 'This was changed at the same moment by someone else (409 Conflict). Reload the page and try again.';
    default:
      return `Couldn't ${copy.action}. Please try again.`;
  }
}
