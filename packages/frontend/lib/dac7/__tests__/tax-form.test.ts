import { describe, expect, it } from 'vitest';
import {
  classifyYear,
  initialTaxForm,
  isValidBirthDate,
  needsInformation,
  normalizeAccount,
  validateTaxForm,
  type TaxFormState,
} from '../tax-form';

const NOW = new Date(Date.UTC(2026, 5, 15));

const individual: TaxFormState = {
  ...initialTaxForm(),
  sellerKind: 'individual',
  tin: '12345678Z',
  tinCountry: 'es',
  dateOfBirth: '1988-02-29',
  line1: 'Carrer de Prova 1',
  city: 'Barcelona',
  postalCode: '08001',
  country: 'es',
  financialAccountIdentifier: 'ES91 2100 0418 4502 0005 1332',
};

const entity: TaxFormState = {
  ...individual,
  sellerKind: 'entity',
  dateOfBirth: '',
  businessRegistrationNumber: 'B12345678',
};

describe('birth dates', () => {
  it.each([
    ['1988-02-29', true],
    ['1900-01-01', true],
    ['2026-06-15', true],
    ['2026-06-16', false],
    ['1899-12-31', false],
    ['1987-02-29', false],
    ['1988-13-01', false],
    ['88-02-29', false],
    ['', false],
  ])('%s -> %s', (value, valid) => {
    expect(isValidBirthDate(value, NOW)).toBe(valid);
  });
});

describe('validateTaxForm', () => {
  it('accepts a complete individual and normalises what the server compares', () => {
    const result = validateTaxForm(individual, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.tinCountry).toBe('ES');
    expect(result.input.address.country).toBe('ES');
    expect(result.input.financialAccountIdentifier).toBe('ES9121000418450200051332');
    expect(result.input.dateOfBirth).toBe('1988-02-29');
    expect(result.input.businessRegistrationNumber).toBeUndefined();
  });

  it('accepts a complete entity, which sends a registration number and no date of birth', () => {
    const result = validateTaxForm({ ...entity, dateOfBirth: '1988-02-29' }, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.businessRegistrationNumber).toBe('B12345678');
    expect(result.input.dateOfBirth).toBeUndefined();
  });

  it('asks an individual for a date of birth and an entity for a registration number', () => {
    expect(validateTaxForm({ ...individual, dateOfBirth: '' }, NOW)).toEqual({
      ok: false,
      errors: ['dateOfBirth'],
    });
    expect(validateTaxForm({ ...entity, businessRegistrationNumber: ' ' }, NOW)).toEqual({
      ok: false,
      errors: ['businessRegistrationNumber'],
    });
  });

  it('names every missing field, and a blank form misses them all', () => {
    const blank = validateTaxForm(initialTaxForm(), NOW);
    expect(blank.ok).toBe(false);
    if (blank.ok) return;
    expect(blank.errors).toEqual([
      'tin',
      'tinCountry',
      'dateOfBirth',
      'line1',
      'city',
      'postalCode',
      'country',
      'financialAccountIdentifier',
    ]);
  });

  it('rejects a country that is not two letters and an account that is not alphanumeric', () => {
    const result = validateTaxForm(
      { ...individual, tinCountry: 'ESP', country: 'E1', financialAccountIdentifier: 'ES91-2100' },
      NOW,
    );
    expect(result).toEqual({
      ok: false,
      errors: ['tinCountry', 'country', 'financialAccountIdentifier'],
    });
  });

  it('keeps optional fields out of the request when they are empty', () => {
    const result = validateTaxForm(individual, NOW);
    if (!result.ok) throw new Error('expected a valid form');
    expect(result.input.vatNumber).toBeUndefined();
    expect(result.input.address.line2).toBeUndefined();
    expect(result.input.address.region).toBeUndefined();
  });
});

describe('account normalisation', () => {
  it('drops the spaces an IBAN is printed with', () => {
    expect(normalizeAccount(' ES91 2100  0418 ')).toBe('ES9121000418');
  });
});

describe('what a year means', () => {
  it('distinguishes no sales, exempt, undetermined and reportable', () => {
    expect(classifyYear({ totalSales: 0, goodsExempt: true })).toBe('no_sales');
    expect(classifyYear({ totalSales: 3, goodsExempt: true })).toBe('exempt');
    expect(classifyYear({ totalSales: 3, goodsExempt: null })).toBe('undetermined');
    expect(classifyYear({ totalSales: 40, goodsExempt: false })).toBe('reportable');
  });

  it('asks for information only for a reported year with no profile', () => {
    expect(needsInformation({ reportable: true, profileOnFile: false })).toBe(true);
    expect(needsInformation({ reportable: true, profileOnFile: true })).toBe(false);
    expect(needsInformation({ reportable: false, profileOnFile: false })).toBe(false);
  });
});
