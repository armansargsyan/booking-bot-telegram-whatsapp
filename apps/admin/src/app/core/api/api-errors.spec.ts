import { HttpErrorResponse } from '@angular/common/http';
import { apiErrorDetail, saveErrorMessage } from './api-errors';

const response = (status: number, error: unknown = null) =>
  new HttpErrorResponse({ status, error });
const copy = {
  action: 'save the service',
  notFound: 'This service no longer exists.',
};

describe('apiErrorDetail', () => {
  it('names the fields of validation issues', () => {
    expect(
      apiErrorDetail(
        response(400, {
          message: 'Validation failed',
          issues: [
            { path: 'name', message: 'is too long' },
            { path: 'intervals', message: 'must not overlap' },
            { path: '', message: 'nothing to update' },
          ],
        }),
      ),
    ).toBe(
      'Name: is too long; Working hours: must not overlap; nothing to update',
    );
  });

  it("falls back to the api's message", () => {
    expect(apiErrorDetail(response(400, { message: 'invalid weekday' }))).toBe(
      'invalid weekday',
    );
    expect(apiErrorDetail(response(400, { message: ['a', 'b'] }))).toBe('a, b');
    expect(apiErrorDetail(response(400, 'text'))).toBeNull();
    expect(apiErrorDetail(response(400))).toBeNull();
  });
});

describe('saveErrorMessage', () => {
  it.each([
    [0, "Can't reach the server"],
    [401, 'Sign in again'],
    [403, 'Sign in again'],
    [404, 'This service no longer exists.'],
    [409, '409 Conflict'],
    [500, "Couldn't save the service. Please try again."],
  ])('explains HTTP %s', (status, expected) => {
    expect(saveErrorMessage(response(status), copy)).toContain(expected);
  });

  it("passes on the api's reason for a 400", () => {
    expect(
      saveErrorMessage(
        response(400, { issues: [{ path: 'price', message: 'too big' }] }),
        copy,
      ),
    ).toBe("The server didn't accept this: Price: too big.");
    expect(saveErrorMessage(response(400), copy)).toBe(
      "The server didn't accept this. Check the form and try again.",
    );
  });

  it('has a generic message for anything else', () => {
    expect(saveErrorMessage(new Error('boom'), copy)).toBe(
      'Something went wrong. Please try again.',
    );
  });
});
