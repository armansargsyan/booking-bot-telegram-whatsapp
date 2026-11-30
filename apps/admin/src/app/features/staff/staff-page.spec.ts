import { OVERLAY_DEFAULT_CONFIG } from '@angular/cdk/overlay';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { AdminService, AdminStaff } from '@booking-bot/shared';
import { settle } from '../../core/auth/testing/settle';
import {
  all,
  click,
  one,
  submitForm,
  text,
  type,
} from '../../core/testing/dom';
import { StaffPage } from './staff-page';

const SERVICES: AdminService[] = [
  {
    id: 'cut',
    name: 'Haircut',
    durationMin: 30,
    price: 8000,
    active: true,
    order: 0,
  },
  {
    id: 'beard',
    name: 'Beard trim',
    durationMin: 20,
    price: 5000,
    active: true,
    order: 1,
  },
  {
    id: 'old',
    name: 'Shave',
    durationMin: 20,
    price: 4000,
    active: false,
    order: 2,
  },
];
const ARAM: AdminStaff = {
  id: 'aram',
  name: 'Aram',
  serviceIds: ['beard', 'cut'],
  active: true,
  order: 0,
};
const DAVIT: AdminStaff = {
  id: 'davit',
  name: 'Davit',
  serviceIds: [],
  active: false,
  order: 1,
};

describe('StaffPage', () => {
  let backend: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'staff', component: StaffPage }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: OVERLAY_DEFAULT_CONFIG, useValue: { usePopover: false } },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => backend.verify());

  const page = () => harness.routeNativeElement as HTMLElement;
  const field = (id: string) => one(`#${id}`);

  function answer(staff: AdminStaff[] = [DAVIT, ARAM]): void {
    backend.expectOne('/api/admin/staff').flush(staff);
    backend.expectOne('/api/admin/services').flush(SERVICES);
  }

  async function open(staff?: AdminStaff[]): Promise<void> {
    await harness.navigateByUrl('/staff');
    await settle();
    answer(staff);
    await settle();
  }

  it('lists the barbers with their services and a link to their hours', async () => {
    await open();
    const rows = all('[data-testid="barber"]', page());
    expect(
      rows.map((r) => text(one('[data-testid="barber-name"]', r))),
    ).toEqual(['Aram', 'Davit']);
    expect(one('[data-testid="inactive"]', rows[0])).toBeNull();
    expect(one('[data-testid="inactive"]', rows[1])).not.toBeNull();
    // In the bot's order of services.
    expect(text(one('[data-testid="barber-services"]', rows[0]))).toBe(
      'Haircut, Beard trim',
    );
    expect(one('[data-testid="not-bookable"]', rows[0])).toBeNull();
    expect(text(one('[data-testid="not-bookable"]', rows[1]))).toBe(
      "No services yet: customers can't book this barber.",
    );
    expect(one('[data-testid="hours"]', rows[0])?.getAttribute('href')).toBe(
      '/staff/aram/hours',
    );
  });

  it('flags a barber whose services are all inactive', async () => {
    await open([{ ...ARAM, serviceIds: ['old'] }]);
    const row = all('[data-testid="barber"]', page())[0];
    expect(text(one('[data-testid="barber-services"]', row))).toBe('Shave');
    expect(text(one('[data-testid="not-bookable"]', row))).toBe(
      "All their services are inactive: customers can't book this barber.",
    );
  });

  it('shows loading, empty and error states', async () => {
    await harness.navigateByUrl('/staff');
    await settle();
    expect(one('[data-testid="loading"]', page())).not.toBeNull();
    backend
      .expectOne('/api/admin/staff')
      .flush(null, { status: 500, statusText: 'Server Error' });
    backend.expectOne('/api/admin/services').flush(SERVICES);
    await settle();
    expect(text(one('[data-testid="load-error"]', page()))).toContain(
      "Couldn't load the staff",
    );
    await click(one('[data-testid="load-error"] button', page()));
    answer([]);
    await settle();
    expect(text(one('[data-testid="empty"]', page()))).toContain(
      'No barbers yet',
    );
  });

  it('checks the name before creating a barber', async () => {
    await open();
    await click(one('[data-testid="add-staff"]', page()));
    await submitForm(one('[data-testid="staff-form"]'));
    expect(all('[data-testid="field-error"]').map(text)).toEqual([
      'Enter a name.',
    ]);
    await type(field('staff-order'), '-1');
    expect(all('[data-testid="field-error"]').map(text)).toEqual([
      'Enter a name.',
      "The position can't be negative.",
    ]);
    backend.expectNone('/api/admin/staff');
  });

  it('creates a barber with the services they offer', async () => {
    await open();
    await click(one('[data-testid="add-staff"]', page()));
    const options = all('[data-testid="service-option"]');
    expect(options.map((o) => text(o.parentElement))).toEqual([
      'Haircut',
      'Beard trim',
      'Shave (inactive)',
    ]);
    await type(field('staff-name'), 'Hayk');
    await click(options[1]);
    await click(options[0]);
    await click(options[1]); // and off again
    await submitForm(one('[data-testid="staff-form"]'));

    const post = backend.expectOne({ method: 'POST', url: '/api/admin/staff' });
    expect(post.request.body).toEqual({
      name: 'Hayk',
      order: 2,
      active: true,
      serviceIds: ['cut'],
    });
    post.flush({ ...post.request.body, id: 'hayk' });
    await settle();
    answer([ARAM, DAVIT, { ...post.request.body, id: 'hayk' }]);
    await settle();
    expect(one('[data-testid="staff-dialog"]')).toBeNull();
    expect(all('[data-testid="barber"]', page())).toHaveLength(3);
  });

  it('edits a barber and explains a 404 (a service is gone)', async () => {
    await open();
    await click(
      one('[data-testid="edit"]', all('[data-testid="barber"]', page())[0]),
    );
    expect((field('staff-name') as HTMLInputElement).value).toBe('Aram');
    const options = all('[data-testid="service-option"]') as HTMLInputElement[];
    expect(options.map((o) => o.checked)).toEqual([true, true, false]);
    await click(options[0]); // stop offering haircuts
    await submitForm(one('[data-testid="staff-form"]'));

    const patch = backend.expectOne({
      method: 'PATCH',
      url: '/api/admin/staff/aram',
    });
    expect(patch.request.body).toEqual({
      name: 'Aram',
      order: 0,
      active: true,
      serviceIds: ['beard'],
    });
    patch.flush(
      { statusCode: 404, message: 'Not found' },
      { status: 404, statusText: 'Not Found' },
    );
    await settle();
    answer();
    await settle();
    expect(text(one('[data-testid="save-error"]'))).toContain(
      'one of the chosen services, no longer exists',
    );
  });

  it('deactivates a barber', async () => {
    await open();
    await click(
      one(
        '[data-testid="toggle-active"]',
        all('[data-testid="barber"]', page())[0],
      ),
    );
    const patch = backend.expectOne('/api/admin/staff/aram');
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({ active: false });
    patch.flush({ ...ARAM, active: false });
    await settle();
    backend
      .expectOne('/api/admin/staff')
      .flush([{ ...ARAM, active: false }, DAVIT]);
    await settle();
    expect(all('[data-testid="inactive"]', page())).toHaveLength(2);
  });
});
