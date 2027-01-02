/**
 * How the accessible summary's sentences (#78 API rule 7) write an amount and a
 * date.
 *
 * The sentences are English statements a screen reader reads aloud, so they are
 * written for a PERSON: a calendar date, not an ISO-8601 instant, and an amount
 * rounded the way every price on Mercaria is shown. The API's structured fields
 * keep the machine forms (`observedAt`, integer minor units) beside them, so
 * nothing is lost by the sentence being readable.
 */

import { CURRENCY_PRECISION, type Money } from '@mercaria/shared-types';

/**
 * Prices are shown to two decimals wherever the currency has that many
 * (`formatMoney`'s `DISPLAY_FRACTION_DIGITS`). A currency's STORAGE precision
 * can be far finer — eight decimals for one of them — which is what made a
 * lowest price read `79.97777778` in a sentence meant for a person.
 */
const DISPLAY_FRACTION_DIGITS = 2;

/**
 * Minor units rendered for display (#78 currency rule 7).
 *
 * `CURRENCY_PRECISION` for the divisor and never a hard-coded two: a
 * zero-decimal currency's minor unit IS its major unit, so dividing by a hundred
 * would report one hundredth of the price. The digits SHOWN are capped at the
 * display precision, and never exceed what the currency has — a zero-decimal
 * currency is not given a fractional part it does not own.
 */
export function formatSummaryAmount(money: Money): string {
  const precision = CURRENCY_PRECISION[money.currency];
  const major = money.amount / 10 ** precision;
  return `${major.toFixed(Math.min(precision, DISPLAY_FRACTION_DIGITS))} ${money.currency}`;
}

/**
 * An instant as the calendar date it falls on in UTC — `4 October 2026`.
 *
 * UTC and not the server's zone: a date that depends on where the process runs
 * would name different days for the same observation. An instant that does not
 * parse is returned untouched rather than rendered as `Invalid Date`.
 */
export function formatSummaryDate(instant: string): string {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return instant;
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
