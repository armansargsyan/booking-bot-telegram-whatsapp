import {
  HttpClient,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { AuthClient } from './auth-client';
import { authInterceptor, isApiRequest } from './auth.interceptor';
import { FakeAuthClient, OWNER } from './testing/fake-auth-client';

describe('authInterceptor', () => {
  let fake: FakeAuthClient;
  let http: HttpClient;
  let backend: HttpTestingController;

  beforeEach(() => {
    fake = new FakeAuthClient();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthClient, useValue: fake },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  /** Sends a GET, waits for the (async) token, returns the outgoing request. */
  async function send(url: string) {
    const response = firstValueFrom(http.get(url));
    await new Promise((resolve) => setTimeout(resolve));
    const req = backend.expectOne(url);
    req.flush({});
    await response;
    return req.request;
  }

  it('adds the ID token to /api requests when signed in', async () => {
    fake.restore(OWNER);
    fake.token = 'id-token-123';

    const req = await send('/api/admin/me');

    expect(req.headers.get('Authorization')).toBe('Bearer id-token-123');
  });

  it('sends /api requests without a token when signed out', async () => {
    fake.restore(null);

    const req = await send('/api/health');

    expect(req.headers.has('Authorization')).toBe(false);
  });

  it.each([
    'https://example.com/api/admin/me',
    '//example.com/api/x',
    '/apix',
    '/assets/config.json',
    'api/admin/me',
  ])('never sends the token to %s', async (url) => {
    fake.restore(OWNER);

    const req = await send(url);

    expect(req.headers.has('Authorization')).toBe(false);
  });

  it('matches only same-origin /api paths', () => {
    expect(isApiRequest('/api')).toBe(true);
    expect(isApiRequest('/api/admin/me')).toBe(true);
    expect(isApiRequest('/api?x=1')).toBe(true);
    expect(isApiRequest('/apis')).toBe(false);
    expect(isApiRequest('http://localhost:3000/api/x')).toBe(false);
  });
});
