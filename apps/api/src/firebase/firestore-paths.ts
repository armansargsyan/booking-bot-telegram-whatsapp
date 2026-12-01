import { InvalidDataError } from '../common/errors';

const ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Guards every id that goes into a path: an id with `/` (or `..`) would point
 * at a different document. Ids from chats or HTTP must pass through here.
 */
export function assertId(id: string): string {
  if (!ID.test(id)) throw new InvalidDataError('invalid document id');
  return id;
}

const b = (businessId: string) => `businesses/${assertId(businessId)}`;

/**
 * Collection paths of the data model (docs/PLAN.md). Everything lives under
 * one business document, so a second business is just another document.
 */
export const paths = {
  businesses: 'businesses',
  business: (businessId: string) => b(businessId),
  services: (businessId: string) => `${b(businessId)}/services`,
  staff: (businessId: string) => `${b(businessId)}/staff`,
  workingHours: (businessId: string, staffId: string) =>
    `${b(businessId)}/staff/${assertId(staffId)}/workingHours`,
  daysOff: (businessId: string) => `${b(businessId)}/daysOff`,
  bookings: (businessId: string) => `${b(businessId)}/bookings`,
  slotLocks: (businessId: string) => `${b(businessId)}/slotLocks`,
  customers: (businessId: string) => `${b(businessId)}/customers`,
  processedUpdates: (businessId: string) => `${b(businessId)}/processedUpdates`,
  conversations: (businessId: string) => `${b(businessId)}/conversations`,
  whatsappMenus: (businessId: string) => `${b(businessId)}/whatsappMenus`,
  aiUsage: (businessId: string) => `${b(businessId)}/aiUsage`,
} as const;
