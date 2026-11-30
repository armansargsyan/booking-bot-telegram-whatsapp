/**
 * Slot locks: one document per slot-grid cell a confirmed booking covers, at
 * a deterministic id. Two bookings that overlap always share a cell, so two
 * transactions racing for the same time both read the same lock document and
 * Firestore lets only one of them commit.
 */

/**
 * Lock ids for `[startAt, endAt)` of one barber: `${staffId}_${epochMinute}`,
 * one per `slotStepMin` cell from the start. Starts are on the slot grid, so
 * every booking's cells line up with every other booking's.
 */
export function slotLockIds(
  staffId: string,
  startAt: Date,
  endAt: Date,
  slotStepMin: number,
): string[] {
  const start = Math.floor(startAt.getTime() / 60_000);
  const end = Math.ceil(endAt.getTime() / 60_000);
  const ids: string[] = [];
  for (let minute = start; minute < end; minute += slotStepMin) {
    ids.push(`${staffId}_${minute}`);
  }
  return ids;
}

/** `businesses/{businessId}/slotLocks/{id}` */
export interface SlotLock {
  bookingId: string;
  staffId: string;
  /** Start of the booking holding the lock (stored as a Timestamp). */
  startAt: Date;
}
