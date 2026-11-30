import type { Signal } from '@angular/core';
import { required, schema, validate } from '@angular/forms/signals';
import type { CreateDayOffBody, LocalDate } from '@booking-bot/shared';
import { ADMIN_LIMITS } from '../../core/api/admin-limits';
import { parseLocalDate } from '../../core/time/business-time';

/** The day-off form's model. `staffId: ''` is the whole shop. */
export interface DayOffFormModel {
  date: string;
  staffId: string;
  reason: string;
}

export function newDayOffModel(date: LocalDate): DayOffFormModel {
  return { date, staffId: '', reason: '' };
}

export function dayOffBody(model: DayOffFormModel): CreateDayOffBody {
  return {
    date: model.date,
    staffId: model.staffId === '' ? null : model.staffId,
    reason: model.reason.trim(),
  };
}

/**
 * The api's rules for a day off (`createDayOffBody`), plus one of the
 * admin's own: only today (in Asia/Yerevan) or later, since the page lists
 * upcoming days off.
 */
export function dayOffSchema(today: Signal<LocalDate>) {
  return schema<DayOffFormModel>((path) => {
    required(path.date, { message: 'Pick a date.' });
    validate(path.date, ({ value }) => {
      if (value() === '') return undefined;
      const date = parseLocalDate(value());
      if (!date) return { kind: 'date', message: 'Enter a valid date.' };
      if (date < today()) {
        return {
          kind: 'past',
          message: 'Pick today or a later date (Yerevan time).',
        };
      }
      return undefined;
    });
    validate(path.reason, ({ value }) =>
      value().trim().length > ADMIN_LIMITS.dayOffReasonMax
        ? {
            kind: 'maxLength',
            message: `Use at most ${ADMIN_LIMITS.dayOffReasonMax} characters.`,
          }
        : undefined,
    );
  });
}
