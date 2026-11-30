/**
 * The admin REST API over HTTP: a real Nest app with the global auth guard,
 * the owner guard and the error filter, over in-memory fakes and a fake
 * identity provider (no Firebase, no network beyond localhost).
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { type INestApplication, Logger } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AvailabilityService } from '../availability/availability.service';
import { BookingService } from '../availability/booking.service';
import { FirebaseAuthGuard } from '../auth/firebase-auth.guard';
import {
  IdentityProvider,
  type VerifiedToken,
} from '../auth/identity.provider';
import { OwnerGuard } from '../auth/owner.guard';
import { BookingsRepository } from '../bookings/bookings.repository';
import { BusinessRepository } from '../business/business.repository';
import { DaysOffRepository } from '../business/days-off.repository';
import { ServicesRepository } from '../business/services.repository';
import { StaffRepository } from '../business/staff.repository';
import { WorkingHoursRepository } from '../business/working-hours.repository';
import { FixedClock } from '../common/clock';
import { DomainExceptionFilter } from '../common/domain-exception.filter';
import { CustomersRepository } from '../customers/customers.repository';
import { HealthController } from '../health/health.controller';
import { HealthService } from '../health/health.service';
import {
  FakeBookings,
  FakeBookingService,
  FakeBusinesses,
  FakeCustomers,
  FakeDaysOff,
  FakeHours,
  FakeServices,
  FakeStaff,
  byBusiness,
  Store,
} from '../testing/fakes';
import { AuthModule } from '../auth/auth.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

const B = 'fade-and-co';
const NOW = new Date('2026-11-30T05:00:00Z');

const TOKENS: Record<string, VerifiedToken> = {
  owner: {
    uid: 'owner-1',
    email: 'owner@example.com',
    role: 'owner',
    businessId: B,
  },
  'other-owner': {
    uid: 'owner-2',
    email: null,
    role: 'owner',
    businessId: 'other-shop',
  },
  'ghost-owner': {
    uid: 'owner-3',
    email: null,
    role: 'owner',
    businessId: 'ghost-shop',
  },
  customer: {
    uid: 'user-1',
    email: 'someone@example.com',
    role: null,
    businessId: null,
  },
};

class FakeIdentity extends IdentityProvider {
  async verifyIdToken(token: string) {
    const verified = TOKENS[token];
    if (!verified) {
      throw Object.assign(new Error('Decoding Firebase ID token failed'), {
        code: 'auth/argument-error',
      });
    }
    return verified;
  }
}

const OTHER = 'other-shop';

/** One business's data; both test businesses use the same ids on purpose. */
function fill(d: Store, businessId: string, name: string) {
  Object.assign(d, new Store());
  d.business = {
    id: businessId,
    name,
    timezone: 'Asia/Yerevan',
    currency: 'AMD',
    slotStepMin: 15,
    minLeadMin: 60,
    horizonDays: 14,
    address: '',
    phone: '',
  };
  d.services = [
    {
      id: 'haircut',
      name: `${name} haircut`,
      durationMin: 45,
      price: 6000,
      active: true,
      order: 1,
    },
    {
      id: 'old',
      name: 'Old',
      durationMin: 30,
      price: 1,
      active: false,
      order: 9,
    },
  ];
  d.staff = [
    {
      id: 'aram',
      name: 'Aram',
      serviceIds: ['haircut'],
      active: true,
      order: 1,
    },
  ];
  d.customers.set('telegram_9000000000001', {
    id: 'telegram_9000000000001',
    channel: 'telegram',
    chatId: '9000000000001',
    name: 'Anna (demo)',
    phone: null,
    language: 'en',
    createdAt: NOW,
    lastSeenAt: NOW,
  });
  d.bookings = [
    {
      id: 'b1',
      serviceId: 'haircut',
      staffId: 'aram',
      customerId: 'telegram_9000000000001',
      startAt: new Date('2026-12-01T06:00:00Z'),
      endAt: new Date('2026-12-01T06:45:00Z'),
      date: '2026-12-01',
      status: 'confirmed',
      source: 'telegram',
      priceSnapshot: 6000,
      reminderSentAt: null,
      slotLockIds: [],
      cancelledBy: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'b2',
      serviceId: 'haircut',
      staffId: 'aram',
      customerId: 'telegram_unknown',
      startAt: new Date('2026-12-02T07:00:00Z'),
      endAt: new Date('2026-12-02T07:45:00Z'),
      date: '2026-12-02',
      status: 'cancelled',
      source: 'whatsapp',
      priceSnapshot: 6000,
      reminderSentAt: null,
      slotLockIds: [],
      cancelledBy: 'customer',
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];
}

describe('admin REST API (HTTP)', () => {
  let app: INestApplication;
  let base: string;
  /** Fade & Co, and another business with the same ids. */
  const d = new Store();
  const other = new Store();
  let bookingService: FakeBookingService;

  function reset() {
    fill(d, B, 'Fade & Co');
    fill(other, OTHER, 'Other');
  }

  beforeAll(async () => {
    reset();
    const clock = new FixedClock(NOW);
    const nowhere = new Store();
    // Every repository (and the booking writer) is routed by the businessId
    // it is called with: each business has its own store.
    const route = <T extends object>(make: (s: Store) => T) =>
      byBusiness({ [B]: make(d), [OTHER]: make(other) }, make(nowhere));
    const writer = (s: Store) =>
      new FakeBookingService(
        s,
        new AvailabilityService(
          new FakeBusinesses(s),
          new FakeServices(s),
          new FakeStaff(s),
          new FakeHours(s),
          new FakeDaysOff(s),
          new FakeBookings(s),
          clock,
        ),
        () => clock.now(),
      );
    bookingService = writer(d);
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminController, HealthController],
      providers: [
        AdminService,
        HealthService,
        OwnerGuard,
        { provide: IdentityProvider, useClass: FakeIdentity },
        { provide: APP_GUARD, useClass: FirebaseAuthGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        {
          provide: BusinessRepository,
          useValue: route((s) => new FakeBusinesses(s)),
        },
        {
          provide: ServicesRepository,
          useValue: route((s) => new FakeServices(s)),
        },
        { provide: StaffRepository, useValue: route((s) => new FakeStaff(s)) },
        {
          provide: WorkingHoursRepository,
          useValue: route((s) => new FakeHours(s)),
        },
        {
          provide: DaysOffRepository,
          useValue: route((s) => new FakeDaysOff(s)),
        },
        {
          provide: BookingsRepository,
          useValue: route((s) => new FakeBookings(s)),
        },
        {
          provide: CustomersRepository,
          useValue: route((s) => new FakeCustomers(s)),
        },
        {
          provide: BookingService,
          useValue: byBusiness(
            { [B]: bookingService, [OTHER]: writer(other) },
            writer(nowhere),
          ),
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    base = `${await app.getUrl()}/api`;
    Logger.overrideLogger(false);
  });

  afterAll(async () => {
    await app.close();
    Logger.overrideLogger([
      'log',
      'error',
      'warn',
      'debug',
      'verbose',
      'fatal',
    ]);
  });

  beforeEach(reset);

  async function call(
    method: string,
    path: string,
    { token = 'owner', body }: { token?: string | null; body?: unknown } = {},
  ) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  describe('auth', () => {
    it('health is public', async () => {
      expect((await call('GET', '/health', { token: null })).status).toBe(200);
    });

    it('admin routes need a valid token and the owner role', async () => {
      expect((await call('GET', '/admin/me', { token: null })).status).toBe(
        401,
      );
      const invalid = await call('GET', '/admin/me', { token: 'forged' });
      expect(invalid.status).toBe(401);
      expect(JSON.stringify(invalid.body)).not.toContain('auth/argument-error');
      expect(
        (await call('GET', '/admin/me', { token: 'customer' })).status,
      ).toBe(403);
      expect(await call('GET', '/admin/me')).toEqual({
        status: 200,
        body: { uid: 'owner-1', email: 'owner@example.com', businessId: B },
      });
    });

    it('data is scoped to the business in the claims, not the request', async () => {
      // Both businesses have a booking b1 and a service "haircut".
      const theirs = await call('GET', '/admin/services', {
        token: 'other-owner',
      });
      expect(theirs.body.map((x: { name: string }) => x.name)).toContain(
        'Other haircut',
      );
      expect(JSON.stringify(theirs.body)).not.toContain('Fade & Co');

      expect(
        (
          await call('POST', '/admin/bookings/b1/cancel', {
            token: 'other-owner',
          })
        ).status,
      ).toBe(200);
      expect(other.bookings[0].status).toBe('cancelled');
      expect(d.bookings[0].status).toBe('confirmed');

      expect(
        (
          await call('PATCH', '/admin/services/haircut', {
            token: 'other-owner',
            body: { price: 1 },
          })
        ).status,
      ).toBe(200);
      expect(other.services[0].price).toBe(1);
      expect(d.services[0].price).toBe(6000);

      expect(
        (
          await call('POST', '/admin/days-off', {
            token: 'other-owner',
            body: { date: '2026-12-31', staffId: null },
          })
        ).status,
      ).toBe(201);
      expect(other.daysOff).toHaveLength(1);
      expect(d.daysOff).toHaveLength(0);

      const stats = await call(
        'GET',
        '/admin/stats?from=2026-12-01&to=2026-12-02',
        {
          token: 'other-owner',
        },
      );
      expect(stats.body.totals.cancelled).toBe(2);

      // An owner of a business that doesn't exist gets nothing at all.
      expect(
        (await call('GET', '/admin/services', { token: 'ghost-owner' })).status,
      ).toBe(404);
      // A business id in the query is rejected, not used.
      expect(
        (
          await call(
            'GET',
            '/admin/bookings?from=2026-12-01&to=2026-12-07&businessId=other-shop',
          )
        ).status,
      ).toBe(400);
    });

    it('the real AppModule protects every route with the global guard', async () => {
      // AppModule validates the env when it loads: give it a minimal one.
      vi.stubEnv('FIREBASE_PROJECT_ID', 'demo-booking-bot-test');
      vi.stubEnv('NODE_ENV', 'test');
      const { AppModule } = await import('../app/app.module');
      vi.unstubAllEnvs();
      const providers: unknown[] =
        Reflect.getMetadata('providers', AuthModule) ?? [];
      expect(providers).toContainEqual({
        provide: APP_GUARD,
        useClass: FirebaseAuthGuard,
      });
      const imports: unknown[] =
        Reflect.getMetadata('imports', AppModule) ?? [];
      expect(imports).toContain(AuthModule);
      expect(Reflect.getMetadata('__guards__', AdminController)).toEqual([
        OwnerGuard,
      ]);
    });
  });

  describe('bookings', () => {
    it('lists a range with customer names', async () => {
      const { status, body } = await call(
        'GET',
        '/admin/bookings?from=2026-12-01&to=2026-12-07',
      );
      expect(status).toBe(200);
      expect(body).toHaveLength(2);
      expect(body[0]).toEqual({
        id: 'b1',
        serviceId: 'haircut',
        staffId: 'aram',
        customer: {
          id: 'telegram_9000000000001',
          name: 'Anna (demo)',
          channel: 'telegram',
        },
        startAt: '2026-12-01T06:00:00.000Z',
        endAt: '2026-12-01T06:45:00.000Z',
        date: '2026-12-01',
        status: 'confirmed',
        source: 'telegram',
        price: 6000,
        cancelledBy: null,
      });
      expect(body[1].customer).toEqual({
        id: 'telegram_unknown',
        name: 'Customer',
        channel: null,
      });
    });

    it('validates the range', async () => {
      for (const query of [
        '',
        '?from=2026-12-01',
        '?from=2026-12-07&to=2026-12-01',
        '?from=2026-12-01&to=2027-03-01',
        '?from=yesterday&to=today',
      ]) {
        expect(
          (await call('GET', `/admin/bookings${query}`)).status,
          query,
        ).toBe(400);
      }
    });

    it('cancel and complete go through the booking service', async () => {
      const cancelled = await call('POST', '/admin/bookings/b1/cancel');
      expect(cancelled.status).toBe(200);
      expect(cancelled.body).toMatchObject({
        status: 'cancelled',
        cancelledBy: 'owner',
      });
      expect(bookingService.calls).toBe(1);
      expect((await call('POST', '/admin/bookings/b1/cancel')).status).toBe(
        400,
      );
      expect(
        (await call('POST', '/admin/bookings/missing/cancel')).status,
      ).toBe(404);
      expect((await call('POST', '/admin/bookings/a..b/cancel')).status).toBe(
        400,
      );

      reset();
      // b1 is tomorrow: it can't be done or a no-show yet.
      const early = await call('POST', '/admin/bookings/b1/complete', {
        body: { status: 'done' },
      });
      expect(early.status).toBe(400);
      expect(d.bookings[0].status).toBe('confirmed');

      d.bookings[0].startAt = new Date(NOW.getTime() - 30 * 60_000);
      const noShow = await call('POST', '/admin/bookings/b1/complete', {
        body: { status: 'no_show' },
      });
      expect(noShow.body).toMatchObject({ status: 'no_show' });
      expect(
        (
          await call('POST', '/admin/bookings/b1/complete', {
            body: { status: 'cancelled' },
          })
        ).status,
      ).toBe(400);
    });

    it('a booking conflict is a 409', async () => {
      bookingService.loseNextRace('conflict');
      expect((await call('POST', '/admin/bookings/b1/cancel')).status).toBe(
        409,
      );
    });
  });

  describe('services and staff', () => {
    it('lists all (inactive too), creates and updates with validation', async () => {
      expect(
        (await call('GET', '/admin/services')).body.map(
          (s: { id: string }) => s.id,
        ),
      ).toEqual(['haircut', 'old']);
      const created = await call('POST', '/admin/services', {
        body: {
          name: 'Kids cut',
          durationMin: 30,
          price: 4500,
          active: true,
          order: 4,
        },
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ name: 'Kids cut', durationMin: 30 });

      const updated = await call(
        'PATCH',
        `/admin/services/${created.body.id}`,
        { body: { price: 5000 } },
      );
      expect(updated.body.price).toBe(5000);

      expect(
        (await call('POST', '/admin/services', { body: { name: 'X' } })).status,
      ).toBe(400);
      expect(
        (
          await call('PATCH', '/admin/services/haircut', {
            body: { durationMin: 0 },
          })
        ).status,
      ).toBe(400);
      expect(
        (await call('PATCH', '/admin/services/nope', { body: { price: 1 } }))
          .status,
      ).toBe(404);
    });

    it('patching staff: unknown services or staff are 404, bad ids 400', async () => {
      expect(
        (
          await call('PATCH', '/admin/staff/aram', {
            body: { serviceIds: ['nope'] },
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await call('PATCH', '/admin/staff/nobody', {
            body: { active: false },
          })
        ).status,
      ).toBe(404);
      for (const path of [
        '/admin/staff/a.b',
        '/admin/services/a.b',
        '/admin/staff/a.b/hours',
      ]) {
        const get = path.endsWith('hours');
        const res = await call(
          get ? 'GET' : 'PATCH',
          path,
          get ? {} : { body: { active: true } },
        );
        expect(res.status, path).toBe(400);
      }
    });

    it('staff need existing services', async () => {
      const ok = await call('POST', '/admin/staff', {
        body: {
          name: 'Davit',
          serviceIds: ['haircut'],
          active: true,
          order: 2,
        },
      });
      expect(ok.status).toBe(201);
      expect(
        (
          await call('POST', '/admin/staff', {
            body: {
              name: 'Sona',
              serviceIds: ['nope'],
              active: true,
              order: 3,
            },
          })
        ).status,
      ).toBe(404);
      expect(
        (await call('PATCH', '/admin/staff/aram', { body: { active: false } }))
          .body.active,
      ).toBe(false);
    });
  });

  describe('working hours and days off', () => {
    it('reads and replaces one weekday', async () => {
      const set = await call('PUT', '/admin/staff/aram/hours/2', {
        body: { intervals: [{ start: '10:00', end: '14:00' }] },
      });
      expect(set.status).toBe(200);
      expect(set.body[2]).toEqual([{ start: '10:00', end: '14:00' }]);
      expect((await call('GET', '/admin/staff/aram/hours')).body[1]).toEqual(
        [],
      );

      expect(
        (
          await call('PUT', '/admin/staff/aram/hours/8', {
            body: { intervals: [] },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call('PUT', '/admin/staff/aram/hours/2', {
            body: { intervals: [{ start: '14:00', end: '10:00' }] },
          })
        ).status,
      ).toBe(400);
      expect((await call('GET', '/admin/staff/nobody/hours')).status).toBe(404);
    });

    it('adds, lists and removes days off', async () => {
      const added = await call('POST', '/admin/days-off', {
        body: { date: '2026-12-31', staffId: null, reason: 'New Year' },
      });
      expect(added.status).toBe(201);
      const listed = await call(
        'GET',
        '/admin/days-off?from=2026-12-01&to=2026-12-31',
      );
      expect(listed.body).toEqual([added.body]);
      expect(
        (await call('DELETE', `/admin/days-off/${added.body.id}`)).status,
      ).toBe(204);
      expect(
        (await call('GET', '/admin/days-off?from=2026-12-01&to=2026-12-31'))
          .body,
      ).toEqual([]);
      expect(
        (
          await call('POST', '/admin/days-off', {
            body: { date: '2026-12-31', staffId: 'nobody' },
          })
        ).status,
      ).toBe(404);
    });
  });

  it('stats for a range', async () => {
    const { status, body } = await call(
      'GET',
      '/admin/stats?from=2026-12-01&to=2026-12-02',
    );
    expect(status).toBe(200);
    expect(body.totals).toEqual({
      bookings: 2,
      confirmed: 1,
      done: 0,
      cancelled: 1,
      noShow: 0,
    });
    expect(body.cancellationRate).toBe(0.5);
    expect(body.perDay).toHaveLength(2);
  });
});
