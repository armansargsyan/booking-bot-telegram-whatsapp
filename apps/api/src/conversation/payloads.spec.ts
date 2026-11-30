import { describe, expect, it } from 'vitest';
import { encode, parse, type Payload } from './payloads';

describe('button payloads', () => {
  it('round-trips every kind and stays within Telegram’s 64 bytes', () => {
    const payloads: Payload[] = [
      { type: 'menu', to: 'book' },
      { type: 'menu', to: 'mine' },
      { type: 'nav', to: 'back' },
      { type: 'nav', to: 'home' },
      { type: 'service', serviceId: 'Ab3xYz09QwErTy12UiOp' },
      { type: 'staff', staffId: 'any' },
      { type: 'staff', staffId: 'aram' },
      { type: 'date', date: '2026-12-01' },
      { type: 'slot', startAt: new Date('2026-12-01T06:30:00Z') },
      { type: 'booking', bookingId: 'Ab3xYz09QwErTy12UiOp' },
      { type: 'action', action: 'reschedule' },
      { type: 'confirmBooking', draftKey: 'Ab3_x-9Qw2Er' },
      { type: 'confirmCancel', bookingId: 'Ab3xYz09QwErTy12UiOp' },
      { type: 'reminder', action: 'keep', bookingId: 'Ab3xYz09QwErTy12UiOp' },
      { type: 'reminder', action: 'cancel', bookingId: 'x'.repeat(40) },
      { type: 'reminder', action: 'reschedule', bookingId: 'bk1' },
    ];
    for (const payload of payloads) {
      const raw = encode(payload);
      expect(Buffer.byteLength(raw)).toBeLessThanOrEqual(64);
      expect(parse(raw)).toEqual(payload);
    }
  });

  it('"any barber" is encoded as *, never as a literal id', () => {
    expect(encode({ type: 'staff', staffId: 'any' })).toBe('staff:*');
  });

  it('rejects anything malformed', () => {
    for (const raw of [
      '',
      'ok',
      'ok:abc',
      'ok:' + 'x'.repeat(13),
      'ok:a/b_c-d+e=f',
      'cx:',
      'cx:a/b',
      'staff:any',
      'svc:',
      'svc:a/b',
      'svc:../x',
      'staff:a b',
      'date:2026-02-30',
      'slot:12.5',
      'slot:-1',
      'slot:9999999999',
      'menu:admin',
      'nav:sideways',
      'act:delete',
      'rem:',
      'rem:k',
      'rem:k:',
      'rem:x:bk1',
      'rem:k:a/b',
      'rem:k:bk1:extra',
      'rem:keep:bk1',
      'unknown:1',
      'svc:' + 'x'.repeat(80),
    ]) {
      expect(parse(raw), raw).toBeNull();
    }
  });
});
