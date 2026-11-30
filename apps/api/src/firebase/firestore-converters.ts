import {
  type DocumentData,
  type FirestoreDataConverter,
  type QueryDocumentSnapshot,
  Timestamp,
} from 'firebase-admin/firestore';
import { InvalidDataError } from '../common/errors';

/** A Firestore Timestamp (as stored) to a JS Date. */
export function toDate(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  throw new TypeError('expected a Firestore Timestamp');
}

/** Like `toDate`, but `null`/missing stays `null`. */
export function toDateOrNull(value: unknown): Date | null {
  return value === null || value === undefined ? null : toDate(value);
}

/**
 * Converter for a model with an `id` (the document id, not stored) whose Date
 * fields are stored as Timestamps. `fromData` maps the stored fields back.
 *
 * Dates are converted on `set`/`create` through the converter; a partial
 * `update()` bypasses converters, so pass Timestamps there yourself.
 */
export function modelConverter<T extends { id: string }>(
  fromData: (data: DocumentData) => Omit<T, 'id'>,
): FirestoreDataConverter<T> {
  return {
    toFirestore(model) {
      // The id is the document id, not a field.
      const fields: Record<string, unknown> = { ...(model as T) };
      delete fields['id'];
      return datesToTimestamps(fields);
    },
    fromFirestore(snapshot: QueryDocumentSnapshot) {
      return { id: snapshot.id, ...fromData(snapshot.data()) } as T;
    },
  };
}

/**
 * A partial update for `update()`, which bypasses converters: drops `id` and
 * `undefined` values (optional DTO fields) and converts Dates. An update that
 * changes nothing is rejected.
 */
export function toUpdate(patch: Record<string, unknown>): DocumentData {
  const fields: Record<string, unknown> = { ...patch };
  delete fields['id'];
  const data = datesToTimestamps(fields);
  if (Object.keys(data).length === 0) {
    throw new InvalidDataError('nothing to update');
  }
  return data;
}

function datesToTimestamps(fields: Record<string, unknown>): DocumentData {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [
        key,
        value instanceof Date ? Timestamp.fromDate(value) : value,
      ]),
  );
}
