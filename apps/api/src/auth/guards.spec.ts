import { describe, expect, it } from 'vitest';
import {
  type ExecutionContext,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from './auth-user';
import { FirebaseAuthGuard } from './firebase-auth.guard';
import { IdentityProvider, type VerifiedToken } from './identity.provider';
import { OwnerGuard } from './owner.guard';

class FakeIdentity extends IdentityProvider {
  async verifyIdToken(token: string): Promise<VerifiedToken> {
    if (token === 'outage')
      throw new Error('getaddrinfo ENOTFOUND identitytoolkit');
    if (token !== 'good') {
      throw Object.assign(new Error('Firebase ID token has expired'), {
        code: 'auth/id-token-expired',
      });
    }
    return {
      uid: 'u1',
      email: 'owner@example.com',
      role: 'owner',
      businessId: 'fade-and-co',
    };
  }
}

function context(
  headers: Record<string, string>,
  isPublic = false,
  user?: AuthUser,
) {
  const request: { headers: Record<string, string>; user?: AuthUser } = {
    headers,
    user,
  };
  const handler = () => undefined;
  if (isPublic) Reflect.defineMetadata('isPublic', true, handler);
  return {
    request,
    ctx: {
      getHandler: () => handler,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext,
  };
}

describe('FirebaseAuthGuard', () => {
  const guard = new FirebaseAuthGuard(new Reflector(), new FakeIdentity());

  it('lets @Public() routes through without a token', async () => {
    expect(await guard.canActivate(context({}, true).ctx)).toBe(true);
  });

  it('rejects a missing or malformed Authorization header', async () => {
    const cases: Record<string, string>[] = [
      {},
      { authorization: 'good' },
      { authorization: 'Basic good' },
    ];
    for (const headers of cases) {
      await expect(guard.canActivate(context(headers).ctx)).rejects.toThrow(
        UnauthorizedException,
      );
    }
  });

  it('rejects an invalid token without leaking the provider error', async () => {
    const error = await guard
      .canActivate(context({ authorization: 'Bearer bad' }).ctx)
      .catch((e: Error) => e);
    expect(error).toBeInstanceOf(UnauthorizedException);
    expect((error as Error).message).not.toContain('Firebase');
  });

  it('a Firebase outage is a 503, not "signed out"', async () => {
    const guarded = new FirebaseAuthGuard(new Reflector(), new FakeIdentity());
    (guarded as unknown as { logger: { error: () => void } }).logger.error =
      () => undefined;
    await expect(
      guarded.canActivate(context({ authorization: 'Bearer outage' }).ctx),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('a valid token sets request.user', async () => {
    const { ctx, request } = context({ authorization: 'Bearer good' });
    expect(await guard.canActivate(ctx)).toBe(true);
    expect(request.user).toMatchObject({
      uid: 'u1',
      role: 'owner',
      businessId: 'fade-and-co',
    });
  });
});

describe('OwnerGuard', () => {
  const guard = new OwnerGuard();
  const user = (overrides: Partial<AuthUser>): AuthUser => ({
    uid: 'u1',
    email: null,
    role: 'owner',
    businessId: 'fade-and-co',
    ...overrides,
  });

  it('allows owners with a business', () => {
    expect(guard.canActivate(context({}, false, user({})).ctx)).toBe(true);
  });

  it('refuses everyone else', () => {
    expect(() => guard.canActivate(context({}).ctx)).toThrow(
      UnauthorizedException,
    );
    for (const bad of [
      { role: null },
      { role: 'admin' },
      { businessId: null },
      { businessId: '../other' },
    ]) {
      expect(() =>
        guard.canActivate(context({}, false, user(bad)).ctx),
      ).toThrow(ForbiddenException);
    }
  });
});
