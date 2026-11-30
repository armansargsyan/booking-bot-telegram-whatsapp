import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { signatureMatches, signatureShaped } from './signature';

const SECRET = 'a'.repeat(32); // fake app secret
const body = Buffer.from('{"object":"whatsapp_business_account","entry":[]}');
const sign = (bytes: Buffer, secret = SECRET) =>
  `sha256=${createHmac('sha256', secret).update(bytes).digest('hex')}`;

describe('WhatsApp webhook signature', () => {
  it('accepts the HMAC-SHA256 of the raw bytes with the app secret', () => {
    expect(signatureMatches(body, sign(body), SECRET)).toBe(true);
    // Hex case doesn't matter.
    expect(
      signatureMatches(
        body,
        sign(body).toUpperCase().replace('SHA256', 'sha256'),
        SECRET,
      ),
    ).toBe(true);
  });

  it('rejects a missing, malformed or wrong signature', () => {
    const good = sign(body);
    for (const header of [
      undefined,
      '',
      ['sha256=00'],
      good.slice('sha256='.length), // no prefix
      good.replace('sha256=', 'sha1='),
      good.slice(0, -2), // too short
      `${good}00`, // too long
      `${good.slice(0, -1)}g`, // not hex
      sign(body, 'b'.repeat(32)), // another secret
    ]) {
      expect(signatureMatches(body, header, SECRET)).toBe(false);
    }
  });

  it('rejects a tampered body (same signature, one byte changed)', () => {
    const tampered = Buffer.from(body);
    tampered[tampered.length - 2] = 0x20;
    expect(signatureMatches(tampered, sign(body), SECRET)).toBe(false);
  });

  it('signs bytes, not re-serialised JSON (whitespace matters)', () => {
    const spaced = Buffer.from(body.toString().replace(':', ': '));
    expect(signatureMatches(spaced, sign(body), SECRET)).toBe(false);
  });

  it('checks the header shape before any body is read', () => {
    expect(signatureShaped(sign(body))).toBe(true);
    expect(signatureShaped('sha256=xyz')).toBe(false);
    expect(signatureShaped(undefined)).toBe(false);
  });
});
