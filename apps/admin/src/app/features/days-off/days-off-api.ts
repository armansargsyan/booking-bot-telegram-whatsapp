import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AdminDayOff,
  CreateDayOffBody,
  DateRangeQuery,
} from '@booking-bot/shared';
import { firstValueFrom } from 'rxjs';

const DAYS_OFF_URL = '/api/admin/days-off';

/** `GET /api/admin/days-off?from&to` for `httpResource`. */
export function daysOffRequest(range: DateRangeQuery) {
  return { url: DAYS_OFF_URL, params: { ...range } };
}

/** Day-off mutations of the admin REST API (reads go through httpResource). */
@Injectable({ providedIn: 'root' })
export class DaysOffApi {
  private readonly http = inject(HttpClient);

  /** Adding the same day (and barber) again just updates its reason. */
  add(body: CreateDayOffBody): Promise<AdminDayOff> {
    return firstValueFrom(this.http.post<AdminDayOff>(DAYS_OFF_URL, body));
  }

  remove(id: string): Promise<void> {
    return firstValueFrom(
      this.http.delete<void>(`${DAYS_OFF_URL}/${encodeURIComponent(id)}`),
    );
  }
}
