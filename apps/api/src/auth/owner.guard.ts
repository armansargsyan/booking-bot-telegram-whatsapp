import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthenticatedRequest } from './auth-user';

const ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Admin routes: the caller must be an owner, by the `role: 'owner'` and
 * `businessId` custom claims (set server-side by grant-owner, never from
 * client input). Their data is then scoped to that business.
 */
@Injectable()
export class OwnerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user) throw new UnauthorizedException();
    if (
      user.role !== 'owner' ||
      !user.businessId ||
      !ID.test(user.businessId)
    ) {
      throw new ForbiddenException('Owner access required');
    }
    return true;
  }
}
