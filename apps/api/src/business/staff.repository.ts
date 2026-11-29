import { Inject, Injectable } from '@nestjs/common';
import type { Firestore } from 'firebase-admin/firestore';
import { EntityNotFoundError } from '../common/errors';
import { FIRESTORE } from '../firebase/firebase.tokens';
import { modelConverter, toUpdate } from '../firebase/firestore-converters';
import { assertId, paths } from '../firebase/firestore-paths';
import type { NewStaff, Staff } from './business.models';

export const staffConverter = modelConverter<Staff>((data) => ({
  name: data['name'],
  serviceIds: data['serviceIds'] ?? [],
  active: data['active'],
  order: data['order'],
}));

export abstract class StaffRepository {
  /** Sorted by `order`; active only unless `includeInactive`. */
  abstract list(
    businessId: string,
    options?: { includeInactive?: boolean },
  ): Promise<Staff[]>;
  /** Active staff who offer the service, sorted by `order`. */
  abstract listForService(
    businessId: string,
    serviceId: string,
  ): Promise<Staff[]>;
  abstract get(businessId: string, staffId: string): Promise<Staff | null>;
  abstract create(businessId: string, input: NewStaff): Promise<Staff>;
  /** Throws EntityNotFoundError if the staff member doesn't exist. */
  abstract update(
    businessId: string,
    staffId: string,
    patch: Partial<NewStaff>,
  ): Promise<void>;
}

@Injectable()
export class FirestoreStaffRepository extends StaffRepository {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  async list(
    businessId: string,
    { includeInactive = false }: { includeInactive?: boolean } = {},
  ): Promise<Staff[]> {
    const all = await this.collection(businessId).orderBy('order').get();
    const staff = all.docs.map((doc) => doc.data());
    return includeInactive ? staff : staff.filter((s) => s.active);
  }

  async listForService(
    businessId: string,
    serviceId: string,
  ): Promise<Staff[]> {
    const offering = await this.collection(businessId)
      .where('serviceIds', 'array-contains', assertId(serviceId))
      .get();
    return offering.docs
      .map((doc) => doc.data())
      .filter((s) => s.active)
      .sort((a, b) => a.order - b.order);
  }

  async get(businessId: string, staffId: string): Promise<Staff | null> {
    const snapshot = await this.collection(businessId)
      .doc(assertId(staffId))
      .get();
    return snapshot.data() ?? null;
  }

  async create(businessId: string, input: NewStaff): Promise<Staff> {
    input.serviceIds.forEach(assertId);
    const ref = this.collection(businessId).doc();
    const staff: Staff = { ...input, id: ref.id };
    await ref.create(staff);
    return staff;
  }

  async update(
    businessId: string,
    staffId: string,
    patch: Partial<NewStaff>,
  ): Promise<void> {
    patch.serviceIds?.forEach(assertId);
    const data = toUpdate(patch);
    const ref = this.collection(businessId).doc(assertId(staffId));
    await this.db.runTransaction(async (tx) => {
      if (!(await tx.get(ref)).exists) {
        throw new EntityNotFoundError('staff', staffId);
      }
      tx.update(ref, data);
    });
  }

  private collection(businessId: string) {
    return this.db
      .collection(paths.staff(businessId))
      .withConverter(staffConverter);
  }
}
