import type { IncomingMessage } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import {
  SIGNATURE_HEADER,
  signatureMatches,
  signatureShaped,
} from './signature';

/** Where Meta sends WhatsApp webhooks (GET verification and POST events). */
export const WHATSAPP_WEBHOOK_PATH = '/api/whatsapp/webhook';
/** Largest webhook body read, in bytes; Meta's batches are far smaller. */
export const WHATSAPP_BODY_LIMIT = 512 * 1024;

/** A request whose raw bytes were kept for the signature check. */
export type RawBodyRequest = Request & { rawBody?: Buffer };

/** A body over the limit (answered 413). */
export class TooLargeError extends Error {}

const reply = (res: Response, statusCode: number, message: string) => {
  res.status(statusCode).json({ statusCode, message });
};

/**
 * Express middleware for the webhook path, registered before the JSON body
 * parser (see configureApp). For a POST it reads the raw bytes (capped at
 * WHATSAPP_BODY_LIMIT), checks `X-Hub-Signature-256` against them, and only
 * then parses the JSON itself: an unsigned or tampered body is answered 401
 * and never parsed. A missing or malformed header is refused before the body
 * is read at all. GETs (the verification handshake) go on to the
 * controller. 404 while WhatsApp isn't configured.
 */
export function whatsappWebhookMiddleware(getAppSecret: () => string | null) {
  return (req: RawBodyRequest, res: Response, next: NextFunction): void => {
    const appSecret = getAppSecret();
    if (!appSecret) return reply(res, 404, 'Not Found');
    if (req.method !== 'POST') return next();
    const header = req.headers[SIGNATURE_HEADER];
    if (!signatureShaped(header)) return reply(res, 401, 'Unauthorized');

    readRawBody(req, WHATSAPP_BODY_LIMIT).then(
      (raw) => {
        if (!signatureMatches(raw, header, appSecret)) {
          return reply(res, 401, 'Unauthorized');
        }
        try {
          req.body = JSON.parse(raw.toString('utf8')) as unknown;
        } catch {
          return reply(res, 400, 'Bad Request');
        }
        req.rawBody = raw;
        next();
      },
      (error: unknown) => {
        // Never Express's default handler: it renders stacks outside production.
        if (error instanceof TooLargeError) {
          return reply(res, 413, 'Payload Too Large');
        }
        reply(res, 400, 'Bad Request');
      },
    );
  };
}

/** The request body as bytes; rejects past `limit` without buffering more. */
export function readRawBody(
  req: IncomingMessage,
  limit: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      req.resume(); // Drain without keeping it.
      reject(new TooLargeError());
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const fail = (error: Error) => {
      if (done) return;
      done = true;
      req.removeListener('data', onData);
      req.resume();
      reject(error);
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) return fail(new TooLargeError());
      chunks.push(chunk);
    };
    req.on('data', onData);
    req.once('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    req.once('error', (error) => fail(error));
    req.once('aborted', () => fail(new Error('aborted')));
  });
}
