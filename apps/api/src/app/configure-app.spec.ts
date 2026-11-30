import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppConfigService } from '../config/app-config.service';
import { HealthModule } from '../health/health.module';
import { configureApp } from './configure-app';

describe('configureApp', () => {
  let app: NestExpressApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [HealthModule],
      providers: [
        // No channels configured: the webhook middlewares answer 404.
        {
          provide: AppConfigService,
          useValue: { telegram: null, whatsapp: null },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      bodyParser: false,
      logger: false,
    });
    configureApp(app);
    // Port 0 on loopback: the OS picks a free port; nothing leaves the machine.
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  it('marks responses no-store and hides the framework', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });

  it('marks early rejections no-store too', async () => {
    const res = await fetch(`${baseUrl}/api/telegram/webhook`, {
      method: 'POST',
    });
    expect(res.status).toBe(404); // Telegram isn't configured
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
