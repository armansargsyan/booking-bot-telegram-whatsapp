import { Module } from '@nestjs/common';
import {
  FirestoreProcessedUpdatesRepository,
  ProcessedUpdatesRepository,
} from './processed-updates.repository';

/** What every chat webhook shares: the dedupe of retried deliveries. */
@Module({
  providers: [
    {
      provide: ProcessedUpdatesRepository,
      useClass: FirestoreProcessedUpdatesRepository,
    },
  ],
  exports: [ProcessedUpdatesRepository],
})
export class WebhooksModule {}
