import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'x-hub-signature-256';

const FORMAT = /^sha256=([0-9a-f]{64})$/i;

/** Whether a header value has the shape of a signature (cheap, before reading the body). */
export const signatureShaped = (header: unknown): header is string =>
  typeof header === 'string' && FORMAT.test(header);

/**
 * Meta's webhook signature: `X-Hub-Signature-256: sha256=<hex>`, the
 * HMAC-SHA256 of the raw request bytes keyed with the app secret. Compared
 * in constant time; anything malformed (missing, wrong prefix or length,
 * not hex) is a mismatch.
 */
export function signatureMatches(
  rawBody: Buffer,
  header: unknown,
  appSecret: string,
): boolean {
  if (!signatureShaped(header)) return false;
  const given = Buffer.from(FORMAT.exec(header)?.[1] ?? '', 'hex');
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}
