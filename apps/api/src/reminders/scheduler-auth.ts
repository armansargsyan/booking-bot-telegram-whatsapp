import { Injectable, Logger, type Provider } from '@nestjs/common';
import { OAuth2Client } from 'google-auth-library';
import { errorName } from '../common/error-name';
import { AppConfigService } from '../config/app-config.service';

/** The claims of a Google-signed OIDC token that the check looks at. */
export interface OidcClaims {
  iss?: string;
  email?: string;
  email_verified?: boolean;
}

/**
 * Verifies a Google-signed ID token's signature, expiry and audience and
 * returns its claims; throws for anything invalid. Behind an interface so
 * tests never fetch Google's certificates.
 */
export abstract class OidcVerifier {
  abstract verify(token: string, audience: string): Promise<OidcClaims>;
}

export class GoogleOidcVerifier extends OidcVerifier {
  private readonly client = new OAuth2Client();

  async verify(token: string, audience: string): Promise<OidcClaims> {
    const ticket = await this.client.verifyIdToken({
      idToken: token,
      audience,
    });
    return ticket.getPayload() ?? {};
  }
}

export const oidcVerifierProvider: Provider = {
  provide: OidcVerifier,
  useFactory: () => new GoogleOidcVerifier(),
};

const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const BEARER = /^Bearer\s+(\S+)$/i;

/**
 * Who may run reminders: Cloud Scheduler, with an OIDC token for the
 * configured audience (the endpoint URL), issued by Google, for the
 * scheduler's verified service-account email. Outside production with no
 * scheduler configured, anyone may (local runs); production always has it
 * (the env schema requires it), and the check refuses if it somehow hasn't.
 */
@Injectable()
export class SchedulerAuth {
  private readonly logger = new Logger(SchedulerAuth.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly verifier: OidcVerifier,
  ) {}

  async allows(authorization: string | undefined): Promise<boolean> {
    const scheduler = this.config.scheduler;
    if (!scheduler) return !this.config.isProduction;
    const token = BEARER.exec(authorization ?? '')?.[1];
    if (!token) return false;
    let claims: OidcClaims;
    try {
      claims = await this.verifier.verify(token, scheduler.audience);
    } catch (error) {
      // Names only: messages can quote the token's claims.
      this.logger.warn(`scheduler token rejected (${errorName(error)})`);
      return false;
    }
    return (
      GOOGLE_ISSUERS.includes(claims.iss ?? '') &&
      claims.email_verified === true &&
      claims.email === scheduler.serviceAccount
    );
  }
}
