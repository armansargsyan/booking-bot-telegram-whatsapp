import type { NextFunction, Request, Response } from 'express';
import { secretMatches } from '../webhooks/secret';

export const SECRET_HEADER = 'x-telegram-bot-api-secret-token';

/**
 * Express middleware for the webhook path, registered before the JSON body
 * parser (see configureApp): a request without the right secret header is
 * answered here, so its body is never read or parsed. 404 while Telegram
 * isn't configured.
 */
export function telegramSecretMiddleware(getSecret: () => string | null) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const secret = getSecret();
    if (!secret) {
      res.status(404).json({ statusCode: 404, message: 'Not Found' });
      return;
    }
    if (!secretMatches(req.headers[SECRET_HEADER], secret)) {
      res.status(401).json({ statusCode: 401, message: 'Unauthorized' });
      return;
    }
    next();
  };
}
