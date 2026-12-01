import { Module } from '@nestjs/common';
import {
  AiUsageRepository,
  FirestoreAiUsageRepository,
} from './ai-usage.repository';
import { intentExtractorProvider } from './intent-extractor';
import { IntentService } from './intent.service';

/**
 * Free text → booking intent (OpenAI structured outputs, when configured),
 * and the per-customer daily count of model calls.
 */
@Module({
  providers: [
    intentExtractorProvider,
    IntentService,
    { provide: AiUsageRepository, useClass: FirestoreAiUsageRepository },
  ],
  exports: [IntentService, AiUsageRepository],
})
export class AiModule {}
