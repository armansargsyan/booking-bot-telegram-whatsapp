import type { Provider } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

/** Graph API version the client calls. Bump deliberately (Meta retires versions after ~2 years). */
export const GRAPH_API_VERSION = 'v24.0';
const GRAPH_ORIGIN = 'https://graph.facebook.com';
/** A send that takes longer is abandoned (the webhook must answer promptly). */
export const SEND_TIMEOUT_MS = 10_000;

/** Graph error code for a free-form message outside the 24-hour window. */
export const OUTSIDE_WINDOW_ERROR = 131047;

export interface ReplyButtonsMessage {
  type: 'interactive';
  interactive: {
    type: 'button';
    body: { text: string };
    action: {
      buttons: { type: 'reply'; reply: { id: string; title: string } }[];
    };
  };
}

export interface ListRow {
  id: string;
  title: string;
  description?: string;
}

export interface ListMessage {
  type: 'interactive';
  interactive: {
    type: 'list';
    body: { text: string };
    action: { button: string; sections: { title: string; rows: ListRow[] }[] };
  };
}

export interface TextMessage {
  type: 'text';
  text: { body: string; preview_url: false };
}

export interface TemplateMessage {
  type: 'template';
  template: {
    name: string;
    language: { code: string };
    components: (
      | { type: 'body'; parameters: { type: 'text'; text: string }[] }
      | {
          type: 'button';
          sub_type: 'quick_reply';
          index: string;
          parameters: { type: 'payload'; payload: string }[];
        }
    )[];
  };
}

/** The message part of a Cloud API send (everything but recipient and product). */
export type WhatsAppMessage =
  TextMessage | ReplyButtonsMessage | ListMessage | TemplateMessage;

/**
 * A failed Cloud API call: the HTTP status and Graph's numeric error code
 * only. Never the response text or the request (which carries the token).
 */
export class WhatsAppApiError extends Error {
  override readonly name = 'WhatsAppApiError';

  constructor(
    readonly status: number | null,
    readonly code: number | null,
  ) {
    super(
      status === null
        ? 'WhatsApp API request failed (network or timeout)'
        : `WhatsApp API error ${status}${code === null ? '' : ` (code ${code})`}`,
    );
  }
}

/** The Cloud API calls the bot uses, behind an interface (tests use a fake). */
export abstract class WhatsAppClient {
  /** Sends one message to a customer (`to`: their wa_id). */
  abstract send(to: string, message: WhatsAppMessage): Promise<void>;
}

/**
 * The Graph API over fetch. The token comes from config, goes only into the
 * Authorization header, and never into errors or logs.
 */
export class GraphWhatsAppClient extends WhatsAppClient {
  /** `fetchImpl`: tests only; production uses the global fetch. */
  constructor(
    private readonly config: Pick<AppConfigService, 'whatsapp'>,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    super();
  }

  async send(to: string, message: WhatsAppMessage): Promise<void> {
    const whatsapp = this.config.whatsapp;
    if (!whatsapp) throw new Error('WhatsApp is not configured');
    let response: Response;
    try {
      response = await this.fetchImpl(
        `${GRAPH_ORIGIN}/${GRAPH_API_VERSION}/${whatsapp.phoneNumberId}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${whatsapp.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to,
            ...message,
          }),
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        },
      );
    } catch {
      // Network errors and timeouts: nothing from them is passed on.
      throw new WhatsAppApiError(null, null);
    }
    if (!response.ok) {
      throw new WhatsAppApiError(response.status, await errorCode(response));
    }
    // Unread, the body would hold the pooled connection until GC.
    await response.body?.cancel().catch(() => undefined);
  }
}

/** Graph's `error.code`, if the body has one. */
async function errorCode(response: Response): Promise<number | null> {
  try {
    const body = (await response.json()) as { error?: { code?: unknown } };
    const code = body.error?.code;
    return typeof code === 'number' && Number.isInteger(code) ? code : null;
  } catch {
    return null;
  }
}

/** Nest provider: the client is built from config. */
export const whatsappClientProvider: Provider = {
  provide: WhatsAppClient,
  inject: [AppConfigService],
  useFactory: (config: AppConfigService) => new GraphWhatsAppClient(config),
};
