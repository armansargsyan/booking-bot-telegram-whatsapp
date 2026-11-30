import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AdminService,
  CreateServiceBody,
  UpdateServiceBody,
} from '@booking-bot/shared';
import { firstValueFrom } from 'rxjs';
import { SERVICES_URL } from '../../core/api/admin-resources';

/** Service mutations of the admin REST API (reads go through httpResource). */
@Injectable({ providedIn: 'root' })
export class ServicesApi {
  private readonly http = inject(HttpClient);

  create(body: CreateServiceBody): Promise<AdminService> {
    return firstValueFrom(this.http.post<AdminService>(SERVICES_URL, body));
  }

  update(id: string, patch: UpdateServiceBody): Promise<AdminService> {
    return firstValueFrom(
      this.http.patch<AdminService>(
        `${SERVICES_URL}/${encodeURIComponent(id)}`,
        patch,
      ),
    );
  }
}
