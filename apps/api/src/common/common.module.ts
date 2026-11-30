import { Global, Module } from '@nestjs/common';
import { Clock, SystemClock } from './clock';

/** App-wide helpers: the clock. */
@Global()
@Module({
  providers: [{ provide: Clock, useClass: SystemClock }],
  exports: [Clock],
})
export class CommonModule {}
