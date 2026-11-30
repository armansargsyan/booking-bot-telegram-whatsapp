import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AdminStaff,
  AdminWorkingWeek,
  CreateStaffBody,
  TimeInterval,
  UpdateStaffBody,
  Weekday,
  WorkingDayBody,
} from '@booking-bot/shared';
import { firstValueFrom } from 'rxjs';
import { STAFF_URL } from '../../core/api/admin-resources';

/** `GET /api/admin/staff/:id/hours` (the barber's week) for `httpResource`. */
export function workingWeekUrl(staffId: string): string {
  return `${STAFF_URL}/${encodeURIComponent(staffId)}/hours`;
}

/** Staff mutations of the admin REST API (reads go through httpResource). */
@Injectable({ providedIn: 'root' })
export class StaffApi {
  private readonly http = inject(HttpClient);

  create(body: CreateStaffBody): Promise<AdminStaff> {
    return firstValueFrom(this.http.post<AdminStaff>(STAFF_URL, body));
  }

  update(id: string, patch: UpdateStaffBody): Promise<AdminStaff> {
    return firstValueFrom(
      this.http.patch<AdminStaff>(
        `${STAFF_URL}/${encodeURIComponent(id)}`,
        patch,
      ),
    );
  }

  /** Replaces one weekday's intervals; answers with the whole week. */
  setWorkingDay(
    staffId: string,
    weekday: Weekday,
    intervals: TimeInterval[],
  ): Promise<AdminWorkingWeek> {
    const body: WorkingDayBody = { intervals };
    return firstValueFrom(
      this.http.put<AdminWorkingWeek>(
        `${workingWeekUrl(staffId)}/${weekday}`,
        body,
      ),
    );
  }
}
