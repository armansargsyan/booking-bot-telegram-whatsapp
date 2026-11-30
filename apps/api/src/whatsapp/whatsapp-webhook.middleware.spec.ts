import { PassThrough } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { readRawBody, TooLargeError } from './whatsapp-webhook.middleware';

/** A request stream without Content-Length (chunked), fed by hand. */
const stream = (headers: Record<string, string> = {}) =>
  Object.assign(new PassThrough(), { headers }) as unknown as IncomingMessage &
    PassThrough;

describe('readRawBody', () => {
  it('returns the exact bytes', async () => {
    const req = stream();
    const read = readRawBody(req, 100);
    req.write('{"a":');
    req.end(' 1}');
    expect((await read).toString()).toBe('{"a": 1}');
  });

  it('stops at the limit while streaming, without a Content-Length', async () => {
    const req = stream();
    const read = readRawBody(req, 10);
    req.write('x'.repeat(8));
    req.write('x'.repeat(8));
    await expect(read).rejects.toBeInstanceOf(TooLargeError);
    req.end();
  });

  it('refuses a declared Content-Length over the limit before reading', async () => {
    await expect(
      readRawBody(stream({ 'content-length': '11' }), 10),
    ).rejects.toBeInstanceOf(TooLargeError);
  });

  it('fails on a stream error or an aborted request', async () => {
    const broken = stream();
    const read = readRawBody(broken, 100);
    broken.emit('error', new Error('socket hang up'));
    await expect(read).rejects.toThrow('socket hang up');

    const aborted = stream();
    const readAborted = readRawBody(aborted, 100);
    aborted.emit('aborted');
    await expect(readAborted).rejects.toThrow('aborted');
  });
});
