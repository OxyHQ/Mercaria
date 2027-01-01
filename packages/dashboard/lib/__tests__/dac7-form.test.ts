import { describe, expect, it } from 'vitest';
import type { Dac7TaxProfileDTO, Dac7YearSummaryDTO } from '@mercaria/shared-types';
import {
  DAC7_STANDING_KEYS,
  dac7FormFromProfile,
  dac7NeedsProfile,
  dac7YearStanding,
  emptyDac7Form,
  invalidDac7Fields,
  isValidBirthDate,
  toDac7Input,
} from '../dac7-form';

const NOW = new Date(Date.UTC(2024, 5, 15));

function complete(overrides = {}) {
  return {
    ...emptyDac7Form(),
    sellerKind: 'entity' as const,
    tin: 'B12345678',
    tinCountry: 'es',
    businessRegistrationNumber: 'RM-1',
    line1: 'Carrer 1',
    city: 'Barcelona',
    postalCode: '08001',
    country: 'es',
    financialAccountIdentifier: 'ES91 2100 0418 4502 0005 1332',
    ...overrides,
  };
}

describe('validation', () => {
  it('accepts a complete entity and a complete individual', () => {
    expect(invalidDac7Fields(complete(), NOW)).toEqual([]);
    expect(
      invalidDac7Fields(
        complete({
          sellerKind: 'individual',
          dateOfBirth: '1990-02-28',
          businessRegistrationNumber: '',
        }),
        NOW,
      ),
    ).toEqual([]);
  });

  it('asks an individual for a birth date and an entity for a registration number, not both', () => {
    expect(
      invalidDac7Fields(
        complete({ sellerKind: 'individual', businessRegistrationNumber: '' }),
        NOW,
      ),
    ).toEqual(['dateOfBirth']);
    expect(invalidDac7Fields(complete({ businessRegistrationNumber: '' }), NOW)).toEqual([
      'businessRegistrationNumber',
    ]);
  });

  it('refuses an impossible, malformed or future birth date', () => {
    expect(isValidBirthDate('1990-02-30', NOW)).toBe(false);
    expect(isValidBirthDate('30/02/1990', NOW)).toBe(false);
    expect(isValidBirthDate('2030-01-01', NOW)).toBe(false);
    expect(isValidBirthDate('2000-02-29', NOW)).toBe(true);
    expect(isValidBirthDate('1999-02-29', NOW)).toBe(false);
  });

  it('marks every missing required field and requires the identifiers to be retyped', () => {
    expect(invalidDac7Fields(emptyDac7Form(), NOW)).toEqual([
      'tin',
      'tinCountry',
      'businessRegistrationNumber',
      'line1',
      'city',
      'postalCode',
      'country',
      'financialAccountIdentifier',
    ]);
    expect(invalidDac7Fields(complete({ country: 'Spain', tinCountry: 'E' }), NOW)).toEqual([
      'tinCountry',
      'country',
    ]);
  });
});

describe('what is sent', () => {
  it('normalises countries and the account, and sends only the identity field of the kind', () => {
    const input = toDac7Input(complete({ vatNumber: ' ESB12345678 ' }));
    expect(input.tinCountry).toBe('ES');
    expect(input.address.country).toBe('ES');
    expect(input.financialAccountIdentifier).toBe('ES9121000418450200051332');
    expect(input.vatNumber).toBe('ESB12345678');
    expect(input.businessRegistrationNumber).toBe('RM-1');
    expect(input.dateOfBirth).toBeUndefined();
    const person = toDac7Input(
      complete({
        sellerKind: 'individual',
        dateOfBirth: '1990-02-28',
        businessRegistrationNumber: 'stale',
      }),
    );
    expect(person.dateOfBirth).toBe('1990-02-28');
    expect(person.businessRegistrationNumber).toBeUndefined();
  });
});

describe('an existing profile', () => {
  const profile: Dac7TaxProfileDTO = {
    ownerType: 'store',
    ownerId: 's',
    sellerKind: 'individual',
    tinMasked: '••••5678',
    tinCountry: 'ES',
    dateOfBirthProvided: true,
    address: { line1: 'Carrer 1', city: 'Barcelona', postalCode: '08001', country: 'ES' },
    financialAccountMasked: '••••1332',
    providedAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
  };

  it('never prefills the TIN, the account or the birth date from a masked value', () => {
    const form = dac7FormFromProfile(profile);
    expect(form.tin).toBe('');
    expect(form.financialAccountIdentifier).toBe('');
    expect(form.dateOfBirth).toBe('');
    expect(JSON.stringify(form)).not.toContain('5678');
    expect(JSON.stringify(form)).not.toContain('1332');
    expect(form.line1).toBe('Carrer 1');
    expect(form.sellerKind).toBe('individual');
  });
});

describe('the year standing', () => {
  const base: Dac7YearSummaryDTO = {
    year: 2024,
    quarters: [],
    totalSales: 3,
    considerationByCurrency: {},
    feesByCurrency: {},
    goodsExempt: false,
    reportable: true,
    profileOnFile: false,
  };
  it('keeps exempt, reportable and undetermined apart', () => {
    expect(dac7YearStanding({ ...base, goodsExempt: true, reportable: false })).toBe('exempt');
    expect(dac7YearStanding(base)).toBe('reportable');
    expect(dac7YearStanding({ ...base, goodsExempt: null })).toBe('undetermined');
    expect(dac7YearStanding({ ...base, totalSales: 0, reportable: false })).toBe('no_sales');
    for (const key of Object.values(DAC7_STANDING_KEYS)) expect(key).toMatch(/^settings\.dac7\./);
  });
  it('asks for a profile only for a reportable year without one', () => {
    expect(dac7NeedsProfile(base)).toBe(true);
    expect(dac7NeedsProfile({ ...base, profileOnFile: true })).toBe(false);
    expect(dac7NeedsProfile({ ...base, reportable: false })).toBe(false);
  });
});
