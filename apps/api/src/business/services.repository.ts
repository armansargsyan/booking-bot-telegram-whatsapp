import { Inject, Injectable } from '@nestjs/common';
import type { Firestore } from 'firebase-admin/firestore';
import { EntityNotFoundError, InvalidDataError } from '../common/errors';
import { FIRESTORE } from '../firebase/firebase.tokens';
import { modelConverter, toUpdate } from '../firebase/firestore-converters';
import { assertId, paths } from '../firebase/firestore-paths';
import type { NewService, Service } from './business.models';

export const serviceConverter = modelConverter<Service>((data) => ({
  name: data['name'],
  durationMin: data['durationMin'],
  price: data['price'],
  active: data['active'],
  order: data['order'],
}));

/** Durations and prices are positive integers (minutes, currency units). */
export function assertValidService(service: Partial<NewService>): void {
  const { durationMin, price } = service;
  if (
    durationMin !== undefined &&
    (!Number.isInteger(durationMin) || durationMin <= 0)
  ) {
    throw new InvalidDataError('durationMin must be a positive integer');
  }
  if (price !== undefined && (!Number.isInteger(price) || price < 0)) {
    throw new InvalidDataError('price must be a non-negative integer');
  }
}

export abstract class ServicesRepository {
  /** Sorted by `order`; active only unless `includeInactive`. */
  abstract list(
    businessId: string,
    options?: { includeInactive?: boolean },
  ): Promise<Service[]>;
  abstract get(businessId: string, serviceId: string): Promise<Service | null>;
  abstract create(businessId: string, input: NewService): Promise<Service>;
  /** Throws EntityNotFoundError if the service doesn't exist. */
  abstract update(
    businessId: string,
    serviceId: string,
    patch: Partial<NewService>,
  ): Promise<void>;
}

@Injectable()
export class FirestoreServicesRepository extends ServicesRepository {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  async list(
    businessId: string,
    { includeInactive = false }: { includeInactive?: boolean } = {},
  ): Promise<Service[]> {
    const all = await this.collection(businessId).orderBy('order').get();
    const services = all.docs.map((doc) => doc.data());
    return includeInactive ? services : services.filter((s) => s.active);
  }

  async get(businessId: string, serviceId: string): Promise<Service | null> {
    const snapshot = await this.collection(businessId)
      .doc(assertId(serviceId))
      .get();
    return snapshot.data() ?? null;
  }

  async create(businessId: string, input: NewService): Promise<Service> {
    assertValidService(input);
    const ref = this.collection(businessId).doc();
    const service: Service = { ...input, id: ref.id };
    await ref.create(service);
    return service;
  }

  async update(
    businessId: string,
    serviceId: string,
    patch: Partial<NewService>,
  ): Promise<void> {
    assertValidService(patch);
    const data = toUpdate(patch);
    const ref = this.collection(businessId).doc(assertId(serviceId));
    await this.db.runTransaction(async (tx) => {
      if (!(await tx.get(ref)).exists) {
        throw new EntityNotFoundError('service', serviceId);
      }
      tx.update(ref, data);
    });
  }

  private collection(businessId: string) {
    return this.db
      .collection(paths.services(businessId))
      .withConverter(serviceConverter);
  }
}
