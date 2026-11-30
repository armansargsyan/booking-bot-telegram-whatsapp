/** Read endpoints of the admin REST API shared by several pages. */

/** `GET /api/admin/services`: all services, inactive too. */
export const SERVICES_URL = '/api/admin/services';

/** `GET /api/admin/staff`: all barbers, inactive too. */
export const STAFF_URL = '/api/admin/staff';

/** In the bot's order (`order`), then by name for equal positions. */
export function byOrder<T extends { order: number; name: string }>(
  items: readonly T[],
): T[] {
  return [...items].sort(
    (a, b) => a.order - b.order || a.name.localeCompare(b.name),
  );
}
