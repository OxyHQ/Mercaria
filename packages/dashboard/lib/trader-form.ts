/**
 * The trader and product-safety forms' logic, kept out of the screens so the rules
 * (what is required, how a register is declared, how identifiers are split) are
 * testable without rendering (DSA Art. 30-31).
 *
 * The SERVER decides what is complete (`missing` on the profile) and whether a trader
 * is verified; this only decides what the form may send and which fields to mark.
 */

import type {
  ListingTraderSafetyInput,
  TraderProfileDTO,
  TraderProfileInput,
  TraderVerificationMethod,
  TraderVerificationResult,
  TraderVerificationStatus,
} from '@mercaria/shared-types';

export interface TraderFormState {
  legalName: string;
  tradeName: string;
  line1: string;
  line2: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  phone: string;
  email: string;
  idDocumentRef: string;
  /** True when the trader is entered in a trade register. */
  inRegister: boolean;
  registerName: string;
  registerNumber: string;
  certified: boolean;
}

export type TraderFormField =
  | 'legalName'
  | 'line1'
  | 'city'
  | 'postalCode'
  | 'country'
  | 'phone'
  | 'email'
  | 'idDocumentRef'
  | 'registerName'
  | 'registerNumber';

export function emptyTraderForm(): TraderFormState {
  return {
    legalName: '',
    tradeName: '',
    line1: '',
    line2: '',
    city: '',
    region: '',
    postalCode: '',
    country: '',
    phone: '',
    email: '',
    idDocumentRef: '',
    inRegister: false,
    registerName: '',
    registerNumber: '',
    certified: false,
  };
}

export function traderFormFromProfile(profile: TraderProfileDTO | null): TraderFormState {
  if (profile === null) return emptyTraderForm();
  return {
    legalName: profile.legalName,
    tradeName: profile.tradeName ?? '',
    line1: profile.address.line1,
    line2: profile.address.line2 ?? '',
    city: profile.address.city,
    region: profile.address.region ?? '',
    postalCode: profile.address.postalCode,
    country: profile.address.country,
    phone: profile.phone,
    email: profile.email,
    idDocumentRef: profile.idDocumentRef,
    inRegister: !profile.register.none,
    registerName: profile.register.none ? '' : profile.register.name,
    registerNumber: profile.register.none ? '' : profile.register.number,
    certified: profile.productComplianceCertifiedAt !== undefined,
  };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The fields that cannot be sent as they stand. Empty means the form may be saved. */
export function invalidTraderFields(state: TraderFormState): TraderFormField[] {
  const invalid: TraderFormField[] = [];
  const blank = (value: string) => value.trim().length === 0;
  if (blank(state.legalName)) invalid.push('legalName');
  if (blank(state.line1)) invalid.push('line1');
  if (blank(state.city)) invalid.push('city');
  if (blank(state.postalCode)) invalid.push('postalCode');
  if (!/^[A-Za-z]{2}$/.test(state.country.trim())) invalid.push('country');
  if (blank(state.phone)) invalid.push('phone');
  if (!EMAIL.test(state.email.trim())) invalid.push('email');
  if (blank(state.idDocumentRef)) invalid.push('idDocumentRef');
  if (state.inRegister) {
    if (blank(state.registerName)) invalid.push('registerName');
    if (blank(state.registerNumber)) invalid.push('registerNumber');
  }
  return invalid;
}

/** The request body. Optional text is omitted rather than sent empty. */
export function toTraderInput(state: TraderFormState): TraderProfileInput {
  const optional = (value: string) => (value.trim().length > 0 ? value.trim() : undefined);
  const tradeName = optional(state.tradeName);
  const line2 = optional(state.line2);
  const region = optional(state.region);
  return {
    legalName: state.legalName.trim(),
    ...(tradeName ? { tradeName } : {}),
    address: {
      line1: state.line1.trim(),
      ...(line2 ? { line2 } : {}),
      city: state.city.trim(),
      ...(region ? { region } : {}),
      postalCode: state.postalCode.trim(),
      country: state.country.trim().toUpperCase(),
    },
    phone: state.phone.trim(),
    email: state.email.trim(),
    idDocumentRef: state.idDocumentRef.trim(),
    register: state.inRegister
      ? { none: false, name: state.registerName.trim(), number: state.registerNumber.trim() }
      : { none: true },
    productComplianceCertified: state.certified,
  };
}

/**
 * Keys, never sentences: these are `Record`s over the server's closed sets, so a new
 * status or method fails `tsc` here rather than rendering as a blank.
 */
export const TRADER_STATUS_KEYS: Readonly<Record<TraderVerificationStatus, string>> = {
  draft: 'settings.trader.status.draft',
  pending: 'settings.trader.status.pending',
  verified: 'settings.trader.status.verified',
  correction_requested: 'settings.trader.status.correctionRequested',
  suspended: 'settings.trader.status.suspended',
};

export const TRADER_METHOD_KEYS: Readonly<Record<TraderVerificationMethod, string>> = {
  official_database: 'settings.trader.method.officialDatabase',
  supporting_documents: 'settings.trader.method.supportingDocuments',
  eid: 'settings.trader.method.eid',
  manual_review: 'settings.trader.method.manualReview',
};

export const TRADER_RESULT_KEYS: Readonly<Record<TraderVerificationResult, string>> = {
  reliable: 'settings.trader.result.reliable',
  unreliable: 'settings.trader.result.unreliable',
  inconclusive: 'settings.trader.result.inconclusive',
};

/** Statuses from which the trader may send the profile for verification. */
export function canSubmitTrader(status: TraderVerificationStatus | undefined): boolean {
  return status === undefined || status === 'draft' || status === 'correction_requested';
}

/** The "missing" codes the server names, as keys. */
export const TRADER_MISSING_KEYS: Readonly<Record<string, string>> = {
  productComplianceCertified: 'settings.trader.missing.productComplianceCertified',
  register: 'settings.trader.missing.register',
};

/* ── product safety ─────────────────────────────────────────────────────────── */

export interface SafetyFormState {
  manufacturerName: string;
  manufacturerContact: string;
  euResponsiblePerson: string;
  warnings: string;
  safetyInformation: string;
  /** One identifier per line (a comma also separates). */
  identifiers: string;
}

export const emptySafetyForm = (): SafetyFormState => ({
  manufacturerName: '',
  manufacturerContact: '',
  euResponsiblePerson: '',
  warnings: '',
  safetyInformation: '',
  identifiers: '',
});

export function safetyFormFromDto(dto: ListingTraderSafetyInput | null): SafetyFormState {
  if (dto === null) return emptySafetyForm();
  return {
    manufacturerName: dto.manufacturerName,
    manufacturerContact: dto.manufacturerContact,
    euResponsiblePerson: dto.euResponsiblePerson ?? '',
    warnings: dto.warnings ?? '',
    safetyInformation: dto.safetyInformation ?? '',
    identifiers: dto.productIdentifiers.join('\n'),
  };
}

/** Split, trim and de-duplicate, preserving the order the merchant wrote. */
export function parseIdentifiers(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\n,]/)
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ];
}

export type SafetyFormField = 'manufacturerName' | 'manufacturerContact' | 'identifiers';

export function invalidSafetyFields(state: SafetyFormState): SafetyFormField[] {
  const invalid: SafetyFormField[] = [];
  if (state.manufacturerName.trim().length === 0) invalid.push('manufacturerName');
  if (state.manufacturerContact.trim().length === 0) invalid.push('manufacturerContact');
  if (parseIdentifiers(state.identifiers).length === 0) invalid.push('identifiers');
  return invalid;
}

export function toSafetyInput(state: SafetyFormState): ListingTraderSafetyInput {
  const optional = (value: string) => (value.trim().length > 0 ? value.trim() : undefined);
  const euResponsiblePerson = optional(state.euResponsiblePerson);
  const warnings = optional(state.warnings);
  const safetyInformation = optional(state.safetyInformation);
  return {
    manufacturerName: state.manufacturerName.trim(),
    manufacturerContact: state.manufacturerContact.trim(),
    ...(euResponsiblePerson ? { euResponsiblePerson } : {}),
    ...(warnings ? { warnings } : {}),
    ...(safetyInformation ? { safetyInformation } : {}),
    productIdentifiers: parseIdentifiers(state.identifiers),
  };
}
