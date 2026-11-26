/**
 * The reset code as the customer types it.
 *
 * Ported from `edawr-frontend/src/lib/reset-code.ts`.
 *
 * The shop reads it out as `1234 5678` and a text message shows it as one
 * run of digits, so people type it with a space, a dash, or neither. The
 * server keeps the digits (`password_reset.normalise_code`) and is the only
 * thing that decides whether a code is right; this is here so a code that is
 * obviously the wrong length is caught before a round trip that would spend
 * one of the code's five attempts.
 */

/** Codes are eight digits today; six covers an older or shorter SMS code. */
const MIN_DIGITS = 6;
const MAX_DIGITS = 8;

export const digitsOf = (value: string) => value.replace(/\D/g, '');

/** The reason this does not look like a reset code, or `null` if it might be one. */
export function resetCodeProblem(value: string): string | null {
  const digits = digitsOf(value);
  if (!digits) return 'Enter the code the shop gave you.';
  if (digits.length < MIN_DIGITS || digits.length > MAX_DIGITS) {
    return `The code is ${MAX_DIGITS} digits — check it and try again.`;
  }
  return null;
}
