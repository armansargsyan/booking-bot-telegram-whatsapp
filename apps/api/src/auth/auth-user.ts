import type { VerifiedToken } from './identity.provider';

/** The caller, set on the request by FirebaseAuthGuard. */
export type AuthUser = VerifiedToken;

/** An owner: role `owner` and the business they own (checked by OwnerGuard). */
export interface OwnerUser extends AuthUser {
  role: 'owner';
  businessId: string;
}

export interface AuthenticatedRequest {
  user?: AuthUser;
}
