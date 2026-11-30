import { max, maxLength, min, schema, validate } from '@angular/forms/signals';
import type { AdminStaff, CreateStaffBody } from '@booking-bot/shared';
import { ADMIN_LIMITS } from '../../core/api/admin-limits';
import { applyNameRules, wholeNumber } from '../../core/forms/rules';

/** The barber form's model (what the inputs edit). */
export interface StaffFormModel {
  name: string;
  order: number;
  active: boolean;
  serviceIds: string[];
}

export function newStaffModel(nextOrder: number): StaffFormModel {
  return {
    name: '',
    order: Math.min(nextOrder, ADMIN_LIMITS.orderMax),
    active: true,
    serviceIds: [],
  };
}

export function staffModelOf(staff: AdminStaff): StaffFormModel {
  const { name, order, active, serviceIds } = staff;
  return { name, order, active, serviceIds: [...serviceIds] };
}

/** The request body: the name trimmed (as the api does). */
export function staffBody(model: StaffFormModel): CreateStaffBody {
  return { ...model, name: model.name.trim() };
}

/** The api's rules for a barber (`createStaffBody`), checked client-side. */
export const staffSchema = schema<StaffFormModel>((path) => {
  applyNameRules(path.name);

  validate(path.order, ({ value }) => wholeNumber(value()));
  min(path.order, 0, { message: "The position can't be negative." });
  max(path.order, ADMIN_LIMITS.orderMax, {
    message: `The position can be at most ${ADMIN_LIMITS.orderMax}.`,
  });

  maxLength(path.serviceIds, ADMIN_LIMITS.staffServicesMax, {
    message: `Pick at most ${ADMIN_LIMITS.staffServicesMax} services.`,
  });
});
