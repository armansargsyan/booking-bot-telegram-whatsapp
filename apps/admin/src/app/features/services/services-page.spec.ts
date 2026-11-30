import { OVERLAY_DEFAULT_CONFIG } from '@angular/cdk/overlay';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { AdminService } from '@booking-bot/shared';
import { settle } from '../../core/auth/testing/settle';
import {
  all,
  click,
  one,
  submitForm,
  text,
  type,
} from '../../core/testing/dom';
import { ServicesPage } from './services-page';

const CUT: AdminService = {
  id: 'cut',
  name: 'Haircut',
  durationMin: 30,
  price: 8000,
  active: true,
  order: 1,
};
const BEARD: AdminService = {
  id: 'beard',
  name: 'Beard trim',
  durationMin: 20,
  price: 5000,
  active: false,
  order: 0,
};

describe('ServicesPage', () => {
  let backend: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: OVERLAY_DEFAULT_CONFIG, useValue: { usePopover: false } },
      ],
    });
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  async function open(services: AdminService[] = [CUT, BEARD]) {
    const fixture = TestBed.createComponent(ServicesPage);
    await settle();
    backend.expectOne('/api/admin/services').flush(services);
    await settle();
    return fixture.nativeElement as HTMLElement;
  }

  const dialog = () => one('[data-testid="service-dialog"]');
  const field = (id: string) => one(`#${id}`);

  it('lists all services in the bot order, inactive ones marked', async () => {
    const page = await open();
    const rows = all('[data-testid="service"]', page);
    expect(
      rows.map((r) => text(one('[data-testid="service-name"]', r))),
    ).toEqual(['Beard trim', 'Haircut']);
    expect(one('[data-testid="inactive"]', rows[0])).not.toBeNull();
    expect(one('[data-testid="inactive"]', rows[1])).toBeNull();
    expect(text(one('[data-testid="service-meta"]', rows[1]))).toBe(
      '30 min · 8,000 AMD · position 1',
    );
    expect(text(one('[data-testid="toggle-active"]', rows[0]))).toBe(
      'Reactivate',
    );
  });

  it('shows loading, empty and error states', async () => {
    TestBed.createComponent(ServicesPage);
    await settle();
    expect(one('[data-testid="loading"]')).not.toBeNull();
    backend
      .expectOne('/api/admin/services')
      .flush(null, { status: 500, statusText: 'Server Error' });
    await settle();
    expect(text(one('[data-testid="load-error"]'))).toContain(
      "Couldn't load the services",
    );

    await click(one('[data-testid="load-error"] button'));
    backend.expectOne('/api/admin/services').flush([]);
    await settle();
    expect(text(one('[data-testid="empty"]'))).toContain('No services yet');
  });

  it('checks the form before creating a service', async () => {
    const page = await open();
    await click(one('[data-testid="add-service"]', page));
    expect(dialog()).not.toBeNull();
    // A new service goes after the last one.
    expect((field('service-order') as HTMLInputElement).value).toBe('2');

    await type(field('service-name'), '   ');
    await type(field('service-duration'), '3');
    await type(field('service-price'), '-1');
    await submitForm(one('[data-testid="service-form"]'));

    const errors = all('[data-testid="field-error"]').map(text);
    expect(errors).toEqual([
      'Enter a name.',
      'A service takes at least 5 minutes.',
      "The price can't be negative.",
    ]);
    expect(field('service-name')?.getAttribute('aria-describedby')).toBe(
      'service-name-errors',
    );
    expect(one('#service-name-errors')).not.toBeNull();

    await type(field('service-name'), 'x'.repeat(61));
    await type(field('service-duration'), '481');
    await type(field('service-price'), '10000001');
    await type(field('service-order'), '1.5');
    expect(all('[data-testid="field-error"]').map(text)).toEqual([
      'Use at most 60 characters.',
      'A service takes at most 480 minutes (8 hours).',
      'The price can be at most 10,000,000 AMD.',
      'Enter a whole number.',
    ]);
    // Nothing was sent.
    backend.expectNone('/api/admin/services');
  });

  it('creates a service and reloads the list', async () => {
    const page = await open();
    await click(one('[data-testid="add-service"]', page));
    await type(field('service-name'), '  Kids cut ');
    await type(field('service-duration'), '25');
    await type(field('service-price'), '6000');
    await submitForm(one('[data-testid="service-form"]'));

    const post = backend.expectOne({
      method: 'POST',
      url: '/api/admin/services',
    });
    expect(post.request.body).toEqual({
      name: 'Kids cut',
      durationMin: 25,
      price: 6000,
      order: 2,
      active: true,
    });
    post.flush({ ...post.request.body, id: 'kids' });
    await settle();
    backend
      .expectOne({ method: 'GET', url: '/api/admin/services' })
      .flush([CUT, BEARD, { ...post.request.body, id: 'kids' }]);
    await settle();

    expect(dialog()).toBeNull();
    expect(all('[data-testid="service"]', page)).toHaveLength(3);
  });

  it('edits a service, and shows a 400 from the api in the dialog', async () => {
    const page = await open();
    await click(
      one('[data-testid="service"]:nth-child(2) [data-testid="edit"]', page),
    );
    expect((field('service-name') as HTMLInputElement).value).toBe('Haircut');
    await type(field('service-price'), '9000');
    await submitForm(one('[data-testid="service-form"]'));

    const patch = backend.expectOne({
      method: 'PATCH',
      url: '/api/admin/services/cut',
    });
    expect(patch.request.body).toEqual({
      name: 'Haircut',
      durationMin: 30,
      price: 9000,
      order: 1,
      active: true,
    });
    patch.flush(
      {
        statusCode: 400,
        message: 'Validation failed',
        issues: [{ path: 'price', message: 'is too big' }],
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await settle();
    backend.expectOne('/api/admin/services').flush([CUT, BEARD]);
    await settle();

    expect(dialog()).not.toBeNull();
    expect(text(one('[data-testid="save-error"]'))).toBe(
      "The server didn't accept this: Price: is too big.",
    );
  });

  it('shows a 404 when the service is gone', async () => {
    const page = await open();
    await click(
      one('[data-testid="service"]:nth-child(2) [data-testid="edit"]', page),
    );
    await submitForm(one('[data-testid="service-form"]'));
    backend
      .expectOne('/api/admin/services/cut')
      .flush(
        { statusCode: 404, message: 'Not found' },
        { status: 404, statusText: 'Not Found' },
      );
    await settle();
    backend.expectOne('/api/admin/services').flush([BEARD]);
    await settle();
    expect(text(one('[data-testid="save-error"]'))).toContain(
      'This service no longer exists.',
    );
  });

  it('deactivates and reactivates a service', async () => {
    const page = await open();
    const haircut = all('[data-testid="service"]', page)[1];
    await click(one('[data-testid="toggle-active"]', haircut));
    const patch = backend.expectOne({
      method: 'PATCH',
      url: '/api/admin/services/cut',
    });
    expect(patch.request.body).toEqual({ active: false });
    patch.flush({ ...CUT, active: false });
    await settle();
    backend
      .expectOne('/api/admin/services')
      .flush([{ ...CUT, active: false }, BEARD]);
    await settle();
    expect(all('[data-testid="inactive"]', page)).toHaveLength(2);

    await click(all('[data-testid="toggle-active"]', page)[0]);
    const again = backend.expectOne('/api/admin/services/beard');
    expect(again.request.body).toEqual({ active: true });
    again.flush(
      { statusCode: 409, message: 'conflict' },
      { status: 409, statusText: 'Conflict' },
    );
    await settle();
    backend.expectOne('/api/admin/services').flush([CUT, BEARD]);
    await settle();
    expect(text(one('[data-testid="page-error"]', page))).toContain(
      '409 Conflict',
    );
  });
});
