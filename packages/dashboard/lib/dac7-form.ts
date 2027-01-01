/**
 * The DAC7 tax form's logic (Council Directive (EU) 2021/514), kept out of the screen
 * so the rules are testable without rendering.
 *
 * ## The TIN and the account are never prefilled
 *
 * The server returns them MASKED (`••••1234`), and the mask is not something that can
 * be sent back. So an existing profile shows its masked values as text, the form starts
 * with those two fields EMPTY, and a save needs them retyped: a change of any other
 * field re-sends the whole profile, and the server has only what is in the request. The
 * form state holds the identifiers only while the screen is open and nothing here
 * logs, stores or caches them.
 *
 * The SERVER decides what is complete and whether the year is reportable; this only
 * marks the fields it cannot send.
 */

import type {
  Dac7SellerKind,
  Dac7TaxProfileDTO,
  Dac7TaxProfileInput,
  Dac7YearSummaryDTO,
} from '@mercaria/shared-types';

export interface Dac7FormState {
  sellerKind: Dac7SellerKind;
  tin: string;
  tinCountry: string;
  vatNumber: string;
  /** `YYYY-MM-DD`, for an individual. */
  dateOfBirth: string;
  businessRegistrationNumber: string;
  line1: string;
  line2: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  financialAccountIdentifier: string;
}

export type Dac7FormField =
  | 'tin'
  | 'tinCountry'
  | 'dateOfBirth'
  | 'businessRegistrationNumber'
  | 'line1'
  | 'city'
  | 'postalCode'
  | 'country'
  | 'financialAccountIdentifier';

export function emptyDac7Form(): Dac7FormState {
  return {
    sellerKind: 'entity',
    tin: '',
    tinCountry: '',
    vatNumber: '',
    dateOfBirth: '',
    businessRegistrationNumber: '',
    line1: '',
    line2: '',
    city: '',
    region: '',
    postalCode: '',
    country: '',
    financialAccountIdentifier: '',
  };
}

/**
 * An existing profile fills everything the server returns in the clear. The TIN, the
 * account and the date of birth come back masked or as a flag, so they start empty.
 */
export function dac7FormFromProfile(profile: Dac7TaxProfileDTO | null): Dac7FormState {
  if (profile === null) return emptyDac7Form();
  return {
    ...emptyDac7Form(),
    sellerKind: profile.sellerKind,
    tinCountry: profile.tinCountry,
    vatNumber: profile.vatNumber ?? '',
    businessRegistrationNumber: profile.businessRegistrationNumber ?? '',
    line1: profile.address.line1,
    line2: profile.address.line2 ?? '',
    city: profile.address.city,
    region: profile.address.region ?? '',
    postalCode: profile.address.postalCode,
    country: profile.address.country,
  };
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const COUNTRY = /^[A-Za-z]{2}$/;

/** A real, past calendar date in `YYYY-MM-DD`. */
export function isValidBirthDate(value: string, now: Date = new Date()): boolean {
  const match = ISO_DATE.exec(value.trim());
  if (!match) return false;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day) &&
    date.getTime() < now.getTime()
  );
}

export function invalidDac7Fields(state: Dac7FormState, now: Date = new Date()): Dac7FormField[] {
  const invalid: Dac7FormField[] = [];
  if (!state.tin.trim()) invalid.push('tin');
  if (!COUNTRY.test(state.tinCountry.trim())) invalid.push('tinCountry');
  if (state.sellerKind === 'individual') {
    if (!isValidBirthDate(state.dateOfBirth, now)) invalid.push('dateOfBirth');
  } else if (!state.businessRegistrationNumber.trim()) {
    invalid.push('businessRegistrationNumber');
  }
  if (!state.line1.trim()) invalid.push('line1');
  if (!state.city.trim()) invalid.push('city');
  if (!state.postalCode.trim()) invalid.push('postalCode');
  if (!COUNTRY.test(state.country.trim())) invalid.push('country');
  if (!state.financialAccountIdentifier.replace(/\s+/g, ''))
    invalid.push('financialAccountIdentifier');
  return invalid;
}

const optional = (value: string): string | undefined => value.trim() || undefined;

export function toDac7Input(state: Dac7FormState): Dac7TaxProfileInput {
  const individual = state.sellerKind === 'individual';
  return {
    sellerKind: state.sellerKind,
    tin: state.tin.trim(),
    tinCountry: state.tinCountry.trim().toUpperCase(),
    ...(optional(state.vatNumber) ? { vatNumber: optional(state.vatNumber) } : {}),
    ...(individual ? { dateOfBirth: state.dateOfBirth.trim() } : {}),
    ...(!individual ? { businessRegistrationNumber: state.businessRegistrationNumber.trim() } : {}),
    address: {
      line1: state.line1.trim(),
      ...(optional(state.line2) ? { line2: optional(state.line2) } : {}),
      city: state.city.trim(),
      ...(optional(state.region) ? { region: optional(state.region) } : {}),
      postalCode: state.postalCode.trim(),
      country: state.country.trim().toUpperCase(),
    },
    financialAccountIdentifier: state.financialAccountIdentifier.replace(/\s+/g, ''),
  };
}

/** How a year stands for DAC7. The three answers are different facts, so they are three. */
export type Dac7YearStanding = 'exempt' | 'reportable' | 'undetermined' | 'no_sales';

export function dac7YearStanding(summary: Dac7YearSummaryDTO): Dac7YearStanding {
  if (summary.totalSales === 0) return 'no_sales';
  if (summary.goodsExempt === true) return 'exempt';
  if (summary.goodsExempt === null) return 'undetermined';
  return 'reportable';
}

/** Translation keys for each standing — keys, never sentences. */
export const DAC7_STANDING_KEYS: Readonly<Record<Dac7YearStanding, string>> = {
  exempt: 'settings.dac7.year.standing.exempt',
  reportable: 'settings.dac7.year.standing.reportable',
  undetermined: 'settings.dac7.year.standing.undetermined',
  no_sales: 'settings.dac7.year.standing.noSales',
};

/** Whether a reportable year still needs the seller to act. */
export function dac7NeedsProfile(summary: Dac7YearSummaryDTO): boolean {
  return summary.reportable && !summary.profileOnFile;
}
