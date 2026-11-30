/** `POST /api/internal/reminders/run` (Cloud Scheduler): what one run did. */
export interface ReminderRunResponse {
  /** Bookings due in this run's window. */
  due: number;
  sent: number;
  /** Already claimed by another run, changed meanwhile, or no channel to reach the customer. */
  skipped: number;
  /** Claiming or sending failed; after a failed send the claim is released (when possible) for a retry. */
  failed: number;
}
