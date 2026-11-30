import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { secretMatches } from './secret';
import { telegramSecretMiddleware } from './telegram-secret.middleware';

describe('secretMatches', () => {
  it('only the exact secret matches', () => {
    expect(secretMatches('s3cret-value', 's3cret-value')).toBe(true);
    for (const given of [
      's3cret-valu',
      's3cret-value!',
      '',
      undefined,
      ['s3cret-value'],
      1,
    ]) {
      expect(secretMatches(given, 's3cret-value')).toBe(false);
    }
  });
});

describe('telegramSecretMiddleware', () => {
  const run = (secret: string | null, header?: string) => {
    const json = vi.fn();
    const res = { status: vi.fn(() => ({ json })) } as unknown as Response;
    const next = vi.fn() as NextFunction;
    const req = {
      headers: header ? { 'x-telegram-bot-api-secret-token': header } : {},
    } as Request;
    telegramSecretMiddleware(() => secret)(req, res, next);
    return {
      status: (res.status as ReturnType<typeof vi.fn>).mock.calls[0]?.[0],
      next,
    };
  };

  it('passes the right secret on, answers everything else itself', () => {
    expect(run('right', 'right').next).toHaveBeenCalled();
    expect(run('right', 'wrong')).toMatchObject({ status: 401 });
    expect(run('right').status).toBe(401);
    expect(run('right', 'wrong').next).not.toHaveBeenCalled();
    expect(run(null, 'anything')).toMatchObject({ status: 404 });
  });
});
