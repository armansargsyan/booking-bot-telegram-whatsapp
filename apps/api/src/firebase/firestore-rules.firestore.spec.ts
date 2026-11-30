/**
 * firestore.rules against the emulator: no client may read or write, signed
 * in or not (only the api, through the Admin SDK, touches data). Skipped
 * unless FIRESTORE_EMULATOR_HOST is set; run with `npx nx test-firestore api`.
 */
import { describe, expect, it } from 'vitest';

const host = process.env['FIRESTORE_EMULATOR_HOST'];
const PROJECT = 'demo-booking-bot-test';
const base = `http://${host}/v1/projects/${PROJECT}/databases/(default)/documents`;

/** An unsigned ID token; the emulator accepts it as a signed-in user. */
function fakeIdToken(claims: Record<string, unknown>): string {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return [
    encode({ alg: 'none', typ: 'JWT' }),
    encode({
      iss: `https://securetoken.google.com/${PROJECT}`,
      aud: PROJECT,
      iat: now,
      exp: now + 3600,
      sub: 'owner-uid',
      user_id: 'owner-uid',
      firebase: { sign_in_provider: 'google.com', identities: {} },
      ...claims,
    }),
    '',
  ].join('.');
}

const callers: Record<string, Record<string, string>> = {
  'a signed-out client': {},
  'a signed-in owner': {
    Authorization: `Bearer ${fakeIdToken({ role: 'owner', businessId: 'fade-and-co' })}`,
  },
};

const docs = [
  'businesses/fade-and-co',
  'businesses/fade-and-co/bookings/b1',
  'businesses/fade-and-co/customers/telegram_1',
  'anything/else',
];

describe.skipIf(!host)('firestore.rules (emulator)', () => {
  it('the admin bypass works, so the denials below are the rules', async () => {
    const res = await fetch(`${base}/businesses/fade-and-co`, {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer owner',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fields: { name: { stringValue: 'Fade & Co' } } }),
    });
    expect(res.status).toBe(200);
  });

  for (const [who, headers] of Object.entries(callers)) {
    it(`denies ${who} every read and write`, async () => {
      for (const doc of docs) {
        const read = await fetch(`${base}/${doc}`, { headers });
        expect(read.status, `read ${doc}`).toBe(403);

        const write = await fetch(`${base}/${doc}`, {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ fields: { x: { stringValue: 'y' } } }),
        });
        expect(write.status, `write ${doc}`).toBe(403);
      }
    });
  }
});
