import { describe, expect, it, vi } from 'vitest';
import { type ArgumentsHost, NotFoundException } from '@nestjs/common';
import { DomainExceptionFilter } from './domain-exception.filter';
import {
  ConflictError,
  EntityNotFoundError,
  InvalidDataError,
  SlotUnavailableError,
} from './errors';
import { ZodValidationPipe } from './zod-validation.pipe';
import { z } from 'zod';

function run(error: unknown) {
  const json = vi.fn((body: { message?: string }) => body);
  const status = vi.fn((code: number) => ({ json, code }));
  const host = {
    switchToHttp: () => ({ getResponse: () => ({ status }) }),
  } as unknown as ArgumentsHost;
  const filter = new DomainExceptionFilter();
  vi.spyOn(
    (filter as unknown as { logger: { error: () => void } }).logger,
    'error',
  ).mockImplementation(() => undefined);
  filter.catch(error, host);
  return { status: status.mock.calls[0]?.[0], body: json.mock.calls[0]?.[0] };
}

describe('DomainExceptionFilter', () => {
  it('maps domain errors to 404 / 400 / 409', () => {
    expect(run(new EntityNotFoundError('booking', 'b1')).status).toBe(404);
    expect(
      run(new EntityNotFoundError('booking', 'secret-id')).body.message,
    ).toBe('Not found');
    expect(
      run(new InvalidDataError('booking is already cancelled')),
    ).toMatchObject({
      status: 400,
      body: { message: 'booking is already cancelled' },
    });
    expect(run(new SlotUnavailableError('taken')).status).toBe(409);
    expect(run(new ConflictError()).status).toBe(409);
  });

  it('passes HttpExceptions through', () => {
    expect(run(new NotFoundException()).status).toBe(404);
  });

  it('anything else is a generic 500 that leaks nothing', () => {
    const { status, body } = run(
      new Error('7 PERMISSION_DENIED: projects/x/databases/(default)'),
    );
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('PERMISSION_DENIED');
  });
});

describe('ZodValidationPipe', () => {
  const pipe = new ZodValidationPipe(
    z.object({ name: z.string().min(1) }).strict(),
  );

  it('returns the parsed value', () => {
    expect(pipe.transform({ name: 'x' })).toEqual({ name: 'x' });
  });

  it('throws 400 with issues and never echoes values', () => {
    try {
      pipe.transform({ name: '', password: 'hunter2' });
      throw new Error('expected a throw');
    } catch (error) {
      const response = (error as { getResponse: () => unknown }).getResponse();
      expect(response).toMatchObject({
        statusCode: 400,
        message: 'Validation failed',
      });
      expect(JSON.stringify(response)).not.toContain('hunter2');
    }
  });
});
