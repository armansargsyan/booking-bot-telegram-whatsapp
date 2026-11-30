import { Module } from '@nestjs/common';
import { intentExtractorProvider } from './intent-extractor';
import { IntentService } from './intent.service';

/** Free text → booking intent (OpenAI structured outputs, when configured). */
@Module({
  providers: [intentExtractorProvider, IntentService],
  exports: [IntentService],
})
export class AiModule {}
