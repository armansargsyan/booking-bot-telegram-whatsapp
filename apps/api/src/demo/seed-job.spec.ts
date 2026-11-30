import { describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { runSeedJob } from './seed-job';

vi.mock('./demo-seed', () => ({
  seedDemo: vi.fn(async () => ({
    services: 4,
    staff: 3,
    bookings: 6,
    customers: 2,
  })),
}));

const deps = () => ({
  connect: vi.fn(() => ({}) as Firestore),
  log: vi.fn(),
  error: vi.fn(),
  now: () => new Date('2026-11-30T05:00:00Z'),
});

describe('runSeedJob', () => {
  it('needs a project id', async () => {
    const d = deps();
    expect(await runSeedJob([], {}, d)).toBe(1);
    expect(d.connect).not.toHaveBeenCalled();
  });

  it('refuses a real project without --confirm', async () => {
    const d = deps();
    expect(
      await runSeedJob([], { FIREBASE_PROJECT_ID: 'booking-bot-demo-as' }, d),
    ).toBe(1);
    expect(d.error.mock.calls[0][0]).toContain('--confirm');
    expect(d.connect).not.toHaveBeenCalled();
  });

  it('seeds the emulator without --confirm, a real project with it', async () => {
    const emu = deps();
    expect(
      await runSeedJob(
        [],
        {
          FIREBASE_PROJECT_ID: 'demo-x',
          FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
        },
        emu,
      ),
    ).toBe(0);
    expect(emu.log.mock.calls[0][0]).toContain('(emulator)');

    const real = deps();
    expect(
      await runSeedJob(
        ['--confirm'],
        { FIREBASE_PROJECT_ID: 'booking-bot-demo-as' },
        real,
      ),
    ).toBe(0);
    expect(real.connect).toHaveBeenCalledWith('booking-bot-demo-as');
  });

  it('rejects unknown options', async () => {
    const d = deps();
    expect(
      await runSeedJob(['--force'], { FIREBASE_PROJECT_ID: 'x-project' }, d),
    ).toBe(1);
  });
});
