import { Inject, Injectable } from '@nestjs/common';
import type { Auth } from 'firebase-admin/auth';
import { FIREBASE_AUTH } from '../firebase/firebase.tokens';

/** What a verified Firebase ID token tells us. */
export interface VerifiedToken {
  uid: string;
  email: string | null;
  /** Custom claims, set server-side only (see grant-owner). */
  role: string | null;
  businessId: string | null;
}

/** Firebase Auth behind an interface, so tests can replace it. */
export abstract class IdentityProvider {
  /** Rejects for a missing, malformed, expired or revoked token. */
  abstract verifyIdToken(token: string): Promise<VerifiedToken>;
}

@Injectable()
export class FirebaseIdentityProvider extends IdentityProvider {
  constructor(@Inject(FIREBASE_AUTH) private readonly auth: Auth) {
    super();
  }

  async verifyIdToken(token: string): Promise<VerifiedToken> {
    // checkRevoked: a signed-out or disabled owner loses access at once.
    const decoded = await this.auth.verifyIdToken(token, true);
    return {
      uid: decoded.uid,
      email: decoded.email ?? null,
      role: typeof decoded['role'] === 'string' ? decoded['role'] : null,
      businessId:
        typeof decoded['businessId'] === 'string'
          ? decoded['businessId']
          : null,
    };
  }
}
