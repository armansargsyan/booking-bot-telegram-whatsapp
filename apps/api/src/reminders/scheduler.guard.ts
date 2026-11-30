import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { SchedulerAuth } from './scheduler-auth';

/** Where Cloud Scheduler sends the reminders run. */
export const REMINDERS_PATH = '/api/internal/reminders/run';

/**
 * Express middleware for REMINDERS_PATH, registered before the JSON body
 * parser (see configureApp): a request without a valid scheduler token is
 * answered 401 here, so its body is never read.
 */
export function schedulerAuthMiddleware(auth: () => SchedulerAuth) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve()
      .then(() => auth().allows(req.headers.authorization))
      .then(
        (allowed) => {
          if (allowed) next();
          else
            res.status(401).json({ statusCode: 401, message: 'Unauthorized' });
        },
        () => {
          // Never Express's default handler: it renders stacks outside production.
          res
            .status(500)
            .json({ statusCode: 500, message: 'Internal server error' });
        },
      );
  };
}

/**
 * The same check on the controller: defence in depth, in case it is ever
 * mounted without the middleware. Keep both (the certificate cache makes the
 * second verification cheap).
 */
@Injectable()
export class SchedulerGuard implements CanActivate {
  constructor(private readonly auth: SchedulerAuth) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (!(await this.auth.allows(request.headers.authorization))) {
      throw new UnauthorizedException();
    }
    return true;
  }
}
