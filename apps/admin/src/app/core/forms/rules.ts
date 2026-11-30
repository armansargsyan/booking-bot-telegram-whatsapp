import {
  required,
  type SchemaPath,
  validate,
  type ValidationError,
} from '@angular/forms/signals';
import { ADMIN_LIMITS } from '../api/admin-limits';

/**
 * A required name, as the api checks it: trimmed, 1 to
 * `ADMIN_LIMITS.nameMax` characters.
 */
export function applyNameRules(path: SchemaPath<string>): void {
  required(path, { message: 'Enter a name.' });
  validate(path, ({ value }) => {
    const name = value().trim();
    if (value().length > 0 && name.length === 0) {
      return { kind: 'blank', message: 'Enter a name.' };
    }
    if (name.length > ADMIN_LIMITS.nameMax) {
      return {
        kind: 'maxLength',
        message: `Use at most ${ADMIN_LIMITS.nameMax} characters.`,
      };
    }
    return undefined;
  });
}

/** An integer (number inputs also give decimals, or NaN when empty). */
export function wholeNumber(
  value: number,
): ValidationError.WithoutFieldTree | undefined {
  return Number.isInteger(value)
    ? undefined
    : { kind: 'integer', message: 'Enter a whole number.' };
}
