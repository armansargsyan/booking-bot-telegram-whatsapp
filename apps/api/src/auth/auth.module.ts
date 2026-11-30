import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { FirebaseAuthGuard } from './firebase-auth.guard';
import {
  FirebaseIdentityProvider,
  IdentityProvider,
} from './identity.provider';
import { OwnerGuard } from './owner.guard';

/** Authentication for every route (global guard) and the owner role. */
@Global()
@Module({
  providers: [
    { provide: IdentityProvider, useClass: FirebaseIdentityProvider },
    { provide: APP_GUARD, useClass: FirebaseAuthGuard },
    OwnerGuard,
  ],
  exports: [IdentityProvider, OwnerGuard],
})
export class AuthModule {}
