import { HttpErrorResponse } from '@angular/common/http';
import { actionErrorMessage } from './bookings-api';

const response = (status: number, error: unknown = null) =>
  new HttpErrorResponse({ status, error });

describe('actionErrorMessage', () => {
  it.each([
    [0, null, "Can't reach the server"],
    [404, null, 'This booking no longer exists.'],
    [409, { message: 'conflict' }, '409 Conflict'],
    [401, null, 'Sign in again'],
    [403, null, 'Sign in again'],
    [500, { message: 'Something went wrong' }, 'could not update'],
  ])('explains HTTP %s', (status, body, expected) => {
    expect(actionErrorMessage(response(status, body))).toContain(expected);
  });

  it("passes on the api's reason for a 400", () => {
    expect(
      actionErrorMessage(
        response(400, { message: 'booking is already cancelled' }),
      ),
    ).toBe("This booking can't be changed: booking is already cancelled.");
    expect(actionErrorMessage(response(400, { message: ['a', 'b'] }))).toBe(
      "This booking can't be changed: a, b.",
    );
    expect(actionErrorMessage(response(400))).toBe(
      "This booking can't be changed any more.",
    );
  });

  it('has a generic message for anything else', () => {
    expect(actionErrorMessage(new Error('boom'))).toBe(
      'Something went wrong. Please try again.',
    );
  });
});
