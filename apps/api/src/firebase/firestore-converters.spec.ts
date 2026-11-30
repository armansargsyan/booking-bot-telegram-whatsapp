import { describe, expect, it } from 'vitest';
import {
  type QueryDocumentSnapshot,
  Timestamp,
} from 'firebase-admin/firestore';
import { InvalidDataError } from '../common/errors';
import {
  modelConverter,
  toDate,
  toDateOrNull,
  toUpdate,
} from './firestore-converters';

interface Thing {
  id: string;
  name: string;
  at: Date;
  maybe: Date | null;
}

const converter = modelConverter<Thing>((data) => ({
  name: data['name'],
  at: toDate(data['at']),
  maybe: toDateOrNull(data['maybe']),
}));

const snapshot = (id: string, data: Record<string, unknown>) =>
  ({ id, data: () => data }) as unknown as QueryDocumentSnapshot;

describe('toDate / toDateOrNull', () => {
  it('converts Timestamps and rejects anything else', () => {
    const at = new Date('2026-12-01T10:00:00.000Z');
    expect(toDate(Timestamp.fromDate(at))).toEqual(at);
    expect(() => toDate('2026-12-01')).toThrow(TypeError);
    expect(() => toDate(at)).toThrow(TypeError);
  });

  it('keeps null and missing as null', () => {
    expect(toDateOrNull(null)).toBeNull();
    expect(toDateOrNull(undefined)).toBeNull();
  });
});

describe('modelConverter', () => {
  it('stores Dates as Timestamps, drops the id and undefined fields', () => {
    const at = new Date('2026-12-01T10:00:00.000Z');
    const stored = converter.toFirestore({
      id: 'x1',
      name: 'Haircut',
      at,
      maybe: null,
      extra: undefined,
    } as Thing);

    expect(stored).toEqual({
      name: 'Haircut',
      at: Timestamp.fromDate(at),
      maybe: null,
    });
    expect(stored).not.toHaveProperty('id');
    expect(stored).not.toHaveProperty('extra');
  });

  it('reads the document id and maps stored fields back', () => {
    const at = new Date('2026-12-01T10:00:00.000Z');
    const thing = converter.fromFirestore(
      snapshot('x1', { name: 'Haircut', at: Timestamp.fromDate(at) }),
    );
    expect(thing).toEqual({ id: 'x1', name: 'Haircut', at, maybe: null });
  });
});

describe('toUpdate', () => {
  it('drops id and undefined values and converts Dates', () => {
    const at = new Date('2026-12-01T10:00:00.000Z');
    expect(
      toUpdate({ id: 'x1', name: undefined, price: 4500, at, active: false }),
    ).toEqual({ price: 4500, at: Timestamp.fromDate(at), active: false });
  });

  it('rejects an update that changes nothing', () => {
    expect(() => toUpdate({})).toThrow(InvalidDataError);
    expect(() => toUpdate({ id: 'x1', name: undefined })).toThrow(
      InvalidDataError,
    );
  });
});
