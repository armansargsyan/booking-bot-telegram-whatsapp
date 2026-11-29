import { Module } from '@nestjs/common';
import {
  BookingsRepository,
  FirestoreBookingsRepository,
} from './bookings.repository';

@Module({
  providers: [
    { provide: BookingsRepository, useClass: FirestoreBookingsRepository },
  ],
  exports: [BookingsRepository],
})
export class BookingsModule {}
