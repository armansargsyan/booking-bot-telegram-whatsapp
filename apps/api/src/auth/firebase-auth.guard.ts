import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { AuthenticatedRequest } from './auth-user';
import { IS_PUBLIC_KEY } from './decorators';
import { IdentityProvider } from './identity.provider';

const BEARER = /^Bearer\s+(\S+)$/i;

/**
 * Global guard: every route needs a valid Firebase ID token
 * (`Authorization: Bearer …`) unless it is marked `@Public()`. Sets
 * `request.user`. Provider errors never reach the client.
 */
@Injectable()
export class FirebaseAuthGuard implements CanActivate {
  private readonly logger = new Logger(FirebaseAuthGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly identity: IdentityProvider,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context
      .switchToHttp()
      .getRequest<Request & AuthenticatedRequest>();
    const token = BEARER.exec(request.headers.authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException('Missing bearer token');

    try {
      request.user = await this.identity.verifyIdToken(token);
    } catch (error) {
      // A bad token (expired, revoked, malformed: `auth/*` codes) is a 401;
      // the client doesn't need to know which. Anything else (network, a
      // Firebase outage) is ours: 503, so the admin doesn't look signed out.
      if (isAuthError(error)) {
        throw new UnauthorizedException('Invalid or expired token');
      }
      this.logger.error(
        'token verification failed',
        error instanceof Error ? error.message : String(error),
      );
      throw new ServiceUnavailableException(
        'Sign-in check unavailable, try again',
      );
    }
    return true;
  }
}

function isAuthError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.startsWith('auth/');
}
