import { Module } from '@nestjs/common';
import {
  BusinessRepository,
  FirestoreBusinessRepository,
} from './business.repository';
import {
  DaysOffRepository,
  FirestoreDaysOffRepository,
} from './days-off.repository';
import {
  FirestoreServicesRepository,
  ServicesRepository,
} from './services.repository';
import { FirestoreStaffRepository, StaffRepository } from './staff.repository';
import {
  FirestoreWorkingHoursRepository,
  WorkingHoursRepository,
} from './working-hours.repository';

/** The business catalog: the business, its services, staff, hours and days off. */
@Module({
  providers: [
    { provide: BusinessRepository, useClass: FirestoreBusinessRepository },
    { provide: ServicesRepository, useClass: FirestoreServicesRepository },
    { provide: StaffRepository, useClass: FirestoreStaffRepository },
    {
      provide: WorkingHoursRepository,
      useClass: FirestoreWorkingHoursRepository,
    },
    { provide: DaysOffRepository, useClass: FirestoreDaysOffRepository },
  ],
  exports: [
    BusinessRepository,
    ServicesRepository,
    StaffRepository,
    WorkingHoursRepository,
    DaysOffRepository,
  ],
})
export class BusinessModule {}
