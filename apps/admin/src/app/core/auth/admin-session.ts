import { httpResource } from '@angular/common/http';
import {
  computed,
  effect,
  EnvironmentInjector,
  inject,
  Injectable,
  untracked,
} from '@angular/core';
import type { AdminMe } from '@booking-bot/shared';
import { AuthService } from './auth.service';

/**
 * - `owner`: signed in, and `GET /api/admin/me` accepted the token
 * - `no-access`: signed in without the owner claims (or the api said 401/403)
 * - `error`: the access check failed otherwise (api down, 5xx)
 */
export type AdminAccess =
  'loading' | 'signed-out' | 'owner' | 'no-access' | 'error';

/** Whether the signed-in user may use the admin area, as signals. */
@Injectable({ providedIn: 'root' })
export class AdminSession {
  private readonly auth = inject(AuthService);
  private readonly injector = inject(EnvironmentInjector);

  /** Only asked for users whose token carries the owner claims. */
  private readonly ownerUid = computed(() => {
    const user = this.auth.user();
    return user?.isOwner ? user.uid : null;
  });

  readonly me = httpResource<AdminMe>(() =>
    this.ownerUid() ? '/api/admin/me' : undefined,
  );

  readonly access = computed<AdminAccess>(() => {
    const status = this.auth.status();
    if (status !== 'signed-in') return status;
    if (this.auth.user()?.claimsUnknown) return 'error';
    if (!this.ownerUid()) return 'no-access';
    if (this.me.isLoading()) return 'loading';
    if (this.me.error()) {
      const code = this.me.statusCode();
      return code === 401 || code === 403 ? 'no-access' : 'error';
    }
    return this.me.hasValue() ? 'owner' : 'loading';
  });

  /**
   * The access once it's known (for guards). Reads the current value first:
   * an observable of the signal would replay a stale one (e.g. `signed-out`
   * right after a sign-in). The watcher lives until access settles: if a
   * guarded navigation is superseded meanwhile, it just resolves late (the
   * `/api/admin/me` request ends with a value or an error either way).
   */
  whenSettled(): Promise<AdminAccess> {
    const now = untracked(this.access);
    if (now !== 'loading') return Promise.resolve(now);
    return new Promise((resolve) => {
      const watcher = effect(
        () => {
          const access = this.access();
          if (access === 'loading') return;
          resolve(access);
          watcher.destroy();
        },
        { injector: this.injector },
      );
    });
  }

  /** Fresh claims, then ask the api again ("check again" after a grant). */
  async recheck(): Promise<void> {
    await this.auth.refreshClaims();
    this.me.reload();
  }
}
