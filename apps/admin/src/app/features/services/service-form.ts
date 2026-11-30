import type { AdminService, CreateServiceBody } from '@booking-bot/shared';
import { max, min, schema, validate } from '@angular/forms/signals';
import { ADMIN_LIMITS } from '../../core/api/admin-limits';
import { applyNameRules, wholeNumber } from '../../core/forms/rules';

/** The service form's model (what the inputs edit). */
export interface ServiceFormModel {
  name: string;
  durationMin: number;
  price: number;
  order: number;
  active: boolean;
}

export function newServiceModel(nextOrder: number): ServiceFormModel {
  return {
    name: '',
    durationMin: 30,
    price: 0,
    order: Math.min(nextOrder, ADMIN_LIMITS.orderMax),
    active: true,
  };
}

export function serviceModelOf(service: AdminService): ServiceFormModel {
  const { name, durationMin, price, order, active } = service;
  return { name, durationMin, price, order, active };
}

/** The request body: the model with the name trimmed (as the api does). */
export function serviceBody(model: ServiceFormModel): CreateServiceBody {
  return { ...model, name: model.name.trim() };
}

/** The api's rules for a service (`createServiceBody`), checked client-side. */
export const serviceSchema = schema<ServiceFormModel>((path) => {
  applyNameRules(path.name);

  validate(path.durationMin, ({ value }) => wholeNumber(value()));
  min(path.durationMin, ADMIN_LIMITS.durationMin, {
    message: `A service takes at least ${ADMIN_LIMITS.durationMin} minutes.`,
  });
  max(path.durationMin, ADMIN_LIMITS.durationMax, {
    message: `A service takes at most ${ADMIN_LIMITS.durationMax} minutes (8 hours).`,
  });

  validate(path.price, ({ value }) => wholeNumber(value()));
  min(path.price, 0, { message: "The price can't be negative." });
  max(path.price, ADMIN_LIMITS.priceMax, {
    message: `The price can be at most ${ADMIN_LIMITS.priceMax.toLocaleString('en-US')} AMD.`,
  });

  validate(path.order, ({ value }) => wholeNumber(value()));
  min(path.order, 0, { message: "The position can't be negative." });
  max(path.order, ADMIN_LIMITS.orderMax, {
    message: `The position can be at most ${ADMIN_LIMITS.orderMax}.`,
  });
});
