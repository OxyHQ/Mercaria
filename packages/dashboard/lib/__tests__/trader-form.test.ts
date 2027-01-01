import { describe, expect, it } from 'vitest';
import {
  TRADER_VERIFICATION_METHODS,
  TRADER_VERIFICATION_RESULTS,
  TRADER_VERIFICATION_STATUSES,
  type TraderProfileDTO,
} from '@mercaria/shared-types';
import {
  TRADER_METHOD_KEYS,
  TRADER_RESULT_KEYS,
  TRADER_STATUS_KEYS,
  canSubmitTrader,
  emptySafetyForm,
  emptyTraderForm,
  invalidSafetyFields,
  invalidTraderFields,
  parseIdentifiers,
  safetyFormFromDto,
  toSafetyInput,
  toTraderInput,
  traderFormFromProfile,
} from '../trader-form';

const complete = {
  ...emptyTraderForm(),
  legalName: ' Taller Mercaria S.L. ',
  line1: 'Carrer de Prova 1',
  city: 'Barcelona',
  postalCode: '08001',
  country: 'es',
  phone: '+34 600 000 000',
  email: 'taller@example.test',
  idDocumentRef: 'oxy-file-1',
  certified: true,
};

describe('the trader form', () => {
  it('marks exactly the fields that cannot be sent', () => {
    expect(invalidTraderFields(emptyTraderForm()).sort()).toEqual(
      [
        'city',
        'country',
        'email',
        'idDocumentRef',
        'legalName',
        'line1',
        'phone',
        'postalCode',
      ].sort(),
    );
    expect(invalidTraderFields(complete)).toEqual([]);
    expect(invalidTraderFields({ ...complete, country: 'ESP' })).toEqual(['country']);
    expect(invalidTraderFields({ ...complete, email: 'not-an-email' })).toEqual(['email']);
  });

  it('asks for the register name and number only when the trader is in a register', () => {
    expect(invalidTraderFields({ ...complete, inRegister: true }).sort()).toEqual([
      'registerName',
      'registerNumber',
    ]);
    expect(
      invalidTraderFields({
        ...complete,
        inRegister: true,
        registerName: 'RM',
        registerNumber: '1',
      }),
    ).toEqual([]);
  });

  it('sends a declaration of no register, trimmed text and an upper-case country', () => {
    const input = toTraderInput(complete);
    expect(input.legalName).toBe('Taller Mercaria S.L.');
    expect(input.address.country).toBe('ES');
    expect(input.register).toEqual({ none: true });
    expect(input.productComplianceCertified).toBe(true);
    expect('tradeName' in input).toBe(false);
    expect('line2' in input.address).toBe(false);
  });

  it('sends the register entry when the trader has one', () => {
    const input = toTraderInput({
      ...complete,
      inRegister: true,
      registerName: ' Registro Mercantil ',
      registerNumber: ' B123 ',
    });
    expect(input.register).toEqual({ none: false, name: 'Registro Mercantil', number: 'B123' });
  });

  it('reads a saved profile back into the form', () => {
    const profile: TraderProfileDTO = {
      ownerType: 'store',
      ownerId: 's1',
      status: 'pending',
      legalName: 'A',
      tradeName: 'B',
      address: { line1: '1', line2: '2', city: 'C', region: 'R', postalCode: 'P', country: 'ES' },
      phone: '1',
      email: 'a@b.test',
      idDocumentRef: 'ref',
      register: { none: false, name: 'N', number: '9' },
      productComplianceCertifiedAt: '2027-01-01T00:00:00.000Z',
      missing: [],
      updatedAt: '2027-01-01T00:00:00.000Z',
    };
    const state = traderFormFromProfile(profile);
    expect(state).toMatchObject({
      inRegister: true,
      registerName: 'N',
      certified: true,
      line2: '2',
    });
    expect(toTraderInput(state)).toMatchObject({
      tradeName: 'B',
      productComplianceCertified: true,
    });
    expect(traderFormFromProfile(null)).toEqual(emptyTraderForm());
  });

  it('names every server status, method and result, so a new one fails to compile here', () => {
    for (const status of TRADER_VERIFICATION_STATUSES)
      expect(TRADER_STATUS_KEYS[status]).toBeTruthy();
    for (const method of TRADER_VERIFICATION_METHODS)
      expect(TRADER_METHOD_KEYS[method]).toBeTruthy();
    for (const result of TRADER_VERIFICATION_RESULTS)
      expect(TRADER_RESULT_KEYS[result]).toBeTruthy();
  });

  it('offers submission only before verification or after a correction request', () => {
    expect(canSubmitTrader(undefined)).toBe(true);
    expect(canSubmitTrader('draft')).toBe(true);
    expect(canSubmitTrader('correction_requested')).toBe(true);
    expect(canSubmitTrader('pending')).toBe(false);
    expect(canSubmitTrader('verified')).toBe(false);
    expect(canSubmitTrader('suspended')).toBe(false);
  });
});

describe('the product safety form', () => {
  it('splits identifiers on lines and commas, trims and de-duplicates in order', () => {
    expect(parseIdentifiers(' 4006381333931\nMODEL-X, 4006381333931 ,,\n batch-7 ')).toEqual([
      '4006381333931',
      'MODEL-X',
      'batch-7',
    ]);
    expect(parseIdentifiers('  \n , ')).toEqual([]);
  });

  it('needs a manufacturer, a contact and at least one identifier', () => {
    expect(invalidSafetyFields(emptySafetyForm()).sort()).toEqual([
      'identifiers',
      'manufacturerContact',
      'manufacturerName',
    ]);
    expect(
      invalidSafetyFields({
        ...emptySafetyForm(),
        manufacturerName: 'Acme',
        manufacturerContact: 'acme@example.test',
        identifiers: 'GTIN1',
      }),
    ).toEqual([]);
  });

  it('round-trips the saved record and omits empty optional text', () => {
    const input = toSafetyInput({
      manufacturerName: ' Acme ',
      manufacturerContact: 'acme@example.test',
      euResponsiblePerson: '  ',
      warnings: 'Hot surface',
      safetyInformation: '',
      identifiers: 'A\nB',
    });
    expect(input).toEqual({
      manufacturerName: 'Acme',
      manufacturerContact: 'acme@example.test',
      warnings: 'Hot surface',
      productIdentifiers: ['A', 'B'],
    });
    expect(safetyFormFromDto(input)).toMatchObject({
      warnings: 'Hot surface',
      identifiers: 'A\nB',
    });
    expect(safetyFormFromDto(null)).toEqual(emptySafetyForm());
  });
});
