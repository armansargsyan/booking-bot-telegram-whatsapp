import { describe, expect, it, vi } from 'vitest';
import type { WhatsAppConfig } from '../config/app-config.service';
import {
  GRAPH_API_VERSION,
  GraphWhatsAppClient,
  WhatsAppApiError,
} from './whatsapp.client';

const TOKEN = 'fake-token-never-real';
const config = {
  whatsapp: {
    token: TOKEN,
    phoneNumberId: '1234567890',
    verifyToken: 'v'.repeat(32),
    appSecret: '0'.repeat(32),
    reminderTemplate: null,
  } satisfies WhatsAppConfig,
};
const text = {
  type: 'text',
  text: { body: 'Hi', preview_url: false },
} as const;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('GraphWhatsAppClient (mocked fetch)', () => {
  it('posts to the versioned messages endpoint with the bearer token', async () => {
    const fetchMock = vi.fn(async () =>
      json(200, { messages: [{ id: 'wamid.x' }] }),
    );
    await new GraphWhatsAppClient(config, fetchMock).send('37499000000', text);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/1234567890/messages`,
    );
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '37499000000',
      type: 'text',
      text: { body: 'Hi', preview_url: false },
    });
  });

  it('turns a Graph error into status + code only, never the token or response text', async () => {
    const fetchMock = vi.fn(async () =>
      json(400, {
        error: {
          message: `(#131047) Re-engagement message for ${TOKEN} +37499000000`,
          code: 131047,
          fbtrace_id: 'abc',
        },
      }),
    );
    const error = await new GraphWhatsAppClient(config, fetchMock)
      .send('37499000000', text)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WhatsAppApiError);
    expect(error).toMatchObject({ status: 400, code: 131047 });
    expect(String((error as Error).message)).toBe(
      'WhatsApp API error 400 (code 131047)',
    );
    expect(JSON.stringify(error)).not.toContain(TOKEN);
    expect(String((error as Error).stack)).not.toContain(TOKEN);
  });

  it('copes with error bodies that aren’t JSON', async () => {
    const fetchMock = vi.fn(
      async () => new Response('<html>oops</html>', { status: 502 }),
    );
    await expect(
      new GraphWhatsAppClient(config, fetchMock).send('1', text),
    ).rejects.toMatchObject({
      status: 502,
      code: null,
    });
  });

  it('a network failure or timeout becomes a WhatsAppApiError without details', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error(`connect ECONNREFUSED with Bearer ${TOKEN}`);
    });
    const error = await new GraphWhatsAppClient(config, fetchMock)
      .send('1', text)
      .then(
        () => new Error('expected a failure'),
        (e: unknown) => e as Error,
      );
    expect(error).toMatchObject({ name: 'WhatsAppApiError', status: null });
    expect(error.message).not.toContain(TOKEN);
  });

  it('refuses to send when WhatsApp isn’t configured', async () => {
    const fetchMock = vi.fn();
    await expect(
      new GraphWhatsAppClient({ whatsapp: null }, fetchMock).send('1', text),
    ).rejects.toThrow('WhatsApp is not configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
