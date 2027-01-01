import type {
  Dac7SellerKind,
  Dac7TaxProfileInput,
  Dac7YearSummaryDTO,
} from '@mercaria/shared-types';

/**
 * The DAC7 tax form's rules (Council Directive (EU) 2021/514), as pure functions so
 * they are tested without a screen. What the server enforces again, it enforces
 * again: this only stops an obviously incomplete form being sent.
 *
 * The TIN and the account identifier are held in form state only. They are never
 * prefilled from the server (which returns them masked), never put in a query key
 * and never logged.
 */

export interface TaxFormState {
  sellerKind: Dac7SellerKind;
  tin: string;
  tinCountry: string;
  vatNumber: string;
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

/** A blank form. The secrets start empty even when a profile exists: a change is retyped. */
export function initialTaxForm(): TaxFormState {
  return {
    sellerKind: 'individual',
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

/** The fields an error can name. The screen maps each to a message KEY. */
export type TaxFormField =
  | 'tin'
  | 'tinCountry'
  | 'dateOfBirth'
  | 'businessRegistrationNumber'
  | 'line1'
  | 'city'
  | 'postalCode'
  | 'country'
  | 'financialAccountIdentifier';

export type TaxFormResult =
  { ok: true; input: Dac7TaxProfileInput } | { ok: false; errors: readonly TaxFormField[] };

const COUNTRY = /^[A-Za-z]{2}$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ACCOUNT = /^[A-Za-z0-9]{8,64}$/;

/** A real calendar date in the past, and not before 1900. */
export function isValidBirthDate(value: string, now: Date): boolean {
  const match = ISO_DATE.exec(value.trim());
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1900) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return false;
  }
  return date.getTime() <= now.getTime();
}

/** Spaces are how an IBAN is printed and are not part of it. */
export function normalizeAccount(value: string): string {
  return value.replace(/\s+/g, '');
}

export function validateTaxForm(form: TaxFormState, now: Date = new Date()): TaxFormResult {
  const errors: TaxFormField[] = [];
  if (form.tin.trim().length === 0 || form.tin.trim().length > 64) errors.push('tin');
  if (!COUNTRY.test(form.tinCountry.trim())) errors.push('tinCountry');
  if (form.sellerKind === 'individual') {
    if (!isValidBirthDate(form.dateOfBirth, now)) errors.push('dateOfBirth');
  } else if (form.businessRegistrationNumber.trim().length === 0) {
    errors.push('businessRegistrationNumber');
  }
  if (form.line1.trim().length === 0) errors.push('line1');
  if (form.city.trim().length === 0) errors.push('city');
  if (form.postalCode.trim().length === 0) errors.push('postalCode');
  if (!COUNTRY.test(form.country.trim())) errors.push('country');
  if (!ACCOUNT.test(normalizeAccount(form.financialAccountIdentifier))) {
    errors.push('financialAccountIdentifier');
  }
  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    input: {
      sellerKind: form.sellerKind,
      tin: form.tin.trim(),
      tinCountry: form.tinCountry.trim().toUpperCase(),
      ...(form.vatNumber.trim() ? { vatNumber: form.vatNumber.trim() } : {}),
      ...(form.sellerKind === 'individual' ? { dateOfBirth: form.dateOfBirth.trim() } : {}),
      ...(form.sellerKind === 'entity'
        ? { businessRegistrationNumber: form.businessRegistrationNumber.trim() }
        : {}),
      address: {
        line1: form.line1.trim(),
        ...(form.line2.trim() ? { line2: form.line2.trim() } : {}),
        city: form.city.trim(),
        ...(form.region.trim() ? { region: form.region.trim() } : {}),
        postalCode: form.postalCode.trim(),
        country: form.country.trim().toUpperCase(),
      },
      financialAccountIdentifier: normalizeAccount(form.financialAccountIdentifier),
    },
  };
}

/** What a year means for the seller, in the four words the screen has copy for. */
export type YearOutcome = 'no_sales' | 'exempt' | 'undetermined' | 'reportable';

export function classifyYear(
  summary: Pick<Dac7YearSummaryDTO, 'totalSales' | 'goodsExempt'>,
): YearOutcome {
  if (summary.totalSales === 0) return 'no_sales';
  if (summary.goodsExempt === true) return 'exempt';
  if (summary.goodsExempt === null) return 'undetermined';
  return 'reportable';
}

/** Whether a year is reported and the seller has not yet given the information. */
export function needsInformation(
  summary: Pick<Dac7YearSummaryDTO, 'reportable' | 'profileOnFile'>,
): boolean {
  return summary.reportable && !summary.profileOnFile;
}
