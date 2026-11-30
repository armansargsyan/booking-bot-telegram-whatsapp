import {
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthenticatedRequest, AuthUser, OwnerUser } from './auth-user';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Opts a route (or controller) out of the global FirebaseAuthGuard: health,
 * webhooks and the scheduler endpoint, which verify their own credentials.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** The authenticated caller (`request.user`). */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthUser => {
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user) throw new UnauthorizedException();
    return user;
  },
);

/**
 * The authenticated owner. Checks the claims again at runtime, so a handler
 * typed `OwnerUser` can't get anything else even if OwnerGuard were missing.
 */
export const CurrentOwner = createParamDecorator(
  (_data: unknown, context: ExecutionContext): OwnerUser => {
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user) throw new UnauthorizedException();
    if (user.role !== 'owner' || !user.businessId) {
      throw new ForbiddenException('Owner access required');
    }
    return { ...user, role: 'owner', businessId: user.businessId };
  },
);
