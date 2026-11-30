/** Fake WhatsApp webhook bodies (Cloud API shape) for specs. No real numbers or ids. */

export const FAKE_PHONE_NUMBER_ID = '1234567890';
export const FAKE_WA_ID = '37499000000';

/** A webhook body as Meta sends it, carrying these messages (and/or statuses). */
export function webhookBody(
  messages: unknown[],
  extra: {
    phoneNumberId?: string;
    statuses?: unknown[];
    name?: string;
    waId?: string;
  } = {},
) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA_ID',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '15550000000',
                phone_number_id: extra.phoneNumberId ?? FAKE_PHONE_NUMBER_ID,
              },
              contacts: [
                {
                  profile: { name: extra.name ?? 'Anna' },
                  wa_id: extra.waId ?? FAKE_WA_ID,
                },
              ],
              ...(messages.length > 0 ? { messages } : {}),
              ...(extra.statuses ? { statuses: extra.statuses } : {}),
            },
          },
        ],
      },
    ],
  };
}

let counter = 0;

/** One inbound message with a fresh `wamid…` id. */
export const inboundMessage = (fields: Record<string, unknown>) => ({
  from: FAKE_WA_ID,
  id: `wamid.FAKE${++counter}/x+y==`,
  timestamp: '1764478800',
  ...fields,
});

export const textMessage = (body: string) =>
  inboundMessage({ type: 'text', text: { body } });

/** A pressed reply button or list row (by the id we gave it). */
export const replyMessage = (id: string, kind: 'button' | 'list' = 'list') =>
  inboundMessage({
    type: 'interactive',
    interactive:
      kind === 'button'
        ? { type: 'button_reply', button_reply: { id, title: 'x' } }
        : { type: 'list_reply', list_reply: { id, title: 'x' } },
  });
