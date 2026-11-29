import { Module } from '@nestjs/common';
import {
  CustomersRepository,
  FirestoreCustomersRepository,
} from './customers.repository';

@Module({
  providers: [
    { provide: CustomersRepository, useClass: FirestoreCustomersRepository },
  ],
  exports: [CustomersRepository],
})
export class CustomersModule {}
