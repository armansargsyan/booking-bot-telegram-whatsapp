import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AdminBooking,
  CompleteBookingBody,
  DateRangeQuery,
} from '@booking-bot/shared';
import { firstValueFrom } from 'rxjs';

/** What the owner can do with a confirmed booking. */
export type BookingAction = 'cancel' | 'done' | 'no_show';

/** `GET /api/admin/bookings?from&to` for `httpResource`. */
export function bookingsRequest(range: DateRangeQuery) {
  return { url: '/api/admin/bookings', params: { ...range } };
}

/** Booking mutations of the admin REST API (reads go through httpResource). */
@Injectable({ providedIn: 'root' })
export class BookingsApi {
  private readonly http = inject(HttpClient);

  apply(bookingId: string, action: BookingAction): Promise<AdminBooking> {
    const base = `/api/admin/bookings/${encodeURIComponent(bookingId)}`;
    if (action === 'cancel') {
      return firstValueFrom(this.http.post<AdminBooking>(`${base}/cancel`, {}));
    }
    const body: CompleteBookingBody = { status: action };
    return firstValueFrom(
      this.http.post<AdminBooking>(`${base}/complete`, body),
    );
  }
}

/** A message the owner can act on, for a failed booking action. */
export function actionErrorMessage(error: unknown): string {
  if (!(error instanceof HttpErrorResponse)) {
    return 'Something went wrong. Please try again.';
  }
  const detail = apiMessage(error);
  switch (error.status) {
    case 0:
      return "Can't reach the server. Check your connection and try again.";
    case 400:
      return detail
        ? `This booking can't be changed: ${detail}.`
        : "This booking can't be changed any more.";
    case 404:
      return 'This booking no longer exists.';
    case 409:
      return 'This booking was changed at the same moment by someone else (409 Conflict). The calendar is being refreshed; please check the booking and try again.';
    case 401:
    case 403:
      return 'Your session has no access any more. Sign in again.';
    default:
      return 'The server could not update the booking. Please try again.';
  }
}

function apiMessage(error: HttpErrorResponse): string | null {
  const body: unknown = error.error;
  if (body && typeof body === 'object' && 'message' in body) {
    const message = (body as { message: unknown }).message;
    if (typeof message === 'string') return message;
    if (Array.isArray(message)) return message.join(', ');
  }
  return null;
}
