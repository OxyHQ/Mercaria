/**
 * DAC7 seller information and reporting (Council Directive (EU) 2021/514).
 *
 * Mercaria is a reporting platform operator for the sellers it connects to buyers.
 * Three records, kept apart:
 *
 *  - the seller's TAX PROFILE — who to report: TIN, VAT, date of birth or business
 *    registration number, primary address, financial account identifier;
 *  - the per-quarter TOTALS — how many sales, what consideration, what fees were
 *    withheld, per currency, derived from `orders` and `order_fee_outcomes` and
 *    never edited;
 *  - the COLLECTION REQUEST — the due-diligence workflow: an initial request and two
 *    reminders, with closure or withholding allowed only after 60 days.
 *
 * Nothing here moves money. The ledger stays the only record of Mercaria's
 * commission; these rows are a reporting view of what it and the orders already say.
 */

export const DAC7_OWNER_TYPES = ['user', 'store'] as const;
export type Dac7OwnerType = (typeof DAC7_OWNER_TYPES)[number];

/** Whether the seller is a person (date of birth) or an entity (business registration number). */
export const DAC7_SELLER_KINDS = ['individual', 'entity'] as const;
export type Dac7SellerKind = (typeof DAC7_SELLER_KINDS)[number];

export const DAC7_REQUEST_STATUSES = ['requested', 'provided', 'actioned'] as const;
export type Dac7RequestStatus = (typeof DAC7_REQUEST_STATUSES)[number];

/** What may be done to a seller who never answered: stop new sales, or close the account. */
export const DAC7_REQUEST_ACTIONS = ['restrict_sales', 'close'] as const;
export type Dac7RequestAction = (typeof DAC7_REQUEST_ACTIONS)[number];

/** Why an operator read a seller's unmasked tax data. */
export const DAC7_ACCESS_PURPOSES = ['annual_report', 'seller_request', 'audit'] as const;
export type Dac7AccessPurpose = (typeof DAC7_ACCESS_PURPOSES)[number];

/** A reportable goods seller: 30 or more sales, or consideration over EUR 2,000 (Annex V, Section I.B). */
export const DAC7_GOODS_SALES_THRESHOLD = 30;
/** EUR 2,000 in minor units. */
export const DAC7_GOODS_CONSIDERATION_THRESHOLD_EUR_MINOR = 200_000;

/** Days from the initial request before closure or withholding is allowed (Annex V, Section II.C). */
export const DAC7_ACTION_AFTER_DAYS = 60;
/** The earliest a first reminder may follow the request, and a second the first. */
export const DAC7_FIRST_REMINDER_AFTER_DAYS = 21;
export const DAC7_SECOND_REMINDER_AFTER_DAYS = 14;

export interface Dac7Address {
  line1: string;
  line2?: string;
  city: string;
  region?: string;
  postalCode: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
}

/** What a seller provides. */
export interface Dac7TaxProfileInput {
  sellerKind: Dac7SellerKind;
  /** Tax identification number, and the country that issued it. */
  tin: string;
  tinCountry: string;
  vatNumber?: string;
  /** ISO date `YYYY-MM-DD`. Required for an individual. */
  dateOfBirth?: string;
  /** Required for an entity. */
  businessRegistrationNumber?: string;
  address: Dac7Address;
  /** The financial account the consideration is paid to (an IBAN or equivalent). */
  financialAccountIdentifier: string;
}

/** What the seller sees of their own profile: the TIN and the account are MASKED. */
export interface Dac7TaxProfileDTO {
  ownerType: Dac7OwnerType;
  ownerId: string;
  sellerKind: Dac7SellerKind;
  tinMasked: string;
  tinCountry: string;
  vatNumber?: string;
  dateOfBirthProvided: boolean;
  businessRegistrationNumber?: string;
  address: Dac7Address;
  financialAccountMasked: string;
  providedAt: string;
  updatedAt: string;
}

/** One quarter of one currency: what the seller sold and what Mercaria withheld. */
export interface Dac7QuarterDTO {
  quarter: 1 | 2 | 3 | 4;
  currency: string;
  salesCount: number;
  /** Minor units of `currency`. */
  considerationAmount: number;
  /** Fees and commissions withheld, minor units of `currency`. */
  feesAmount: number;
}

/** A calendar year for one seller, and whether they are exempt from reporting. */
export interface Dac7YearSummaryDTO {
  year: number;
  quarters: readonly Dac7QuarterDTO[];
  totalSales: number;
  /** Total consideration per currency. */
  considerationByCurrency: Readonly<Record<string, number>>;
  feesByCurrency: Readonly<Record<string, number>>;
  /**
   * `true`: fewer than 30 sales AND consideration at most EUR 2,000, so the seller is
   * not reported. `false`: reported. `null`: not decidable from EUR alone (some
   * consideration is in another currency), so the seller is treated as reportable.
   */
  goodsExempt: boolean | null;
  reportable: boolean;
  /** Whether the tax profile needed to report this seller is on file. */
  profileOnFile: boolean;
}

export interface Dac7CollectionRequestDTO {
  year: number;
  status: Dac7RequestStatus;
  initialRequestAt: string;
  firstReminderAt?: string;
  secondReminderAt?: string;
  /** The earliest closure or withholding is allowed: 60 days after the request. */
  actionEligibleAt: string;
  providedAt?: string;
  action?: Dac7RequestAction;
  actionedAt?: string;
}

/** A seller's whole DAC7 standing. */
export interface Dac7SellerStatus {
  profile: Dac7TaxProfileDTO | null;
  /** The open collection request, when Mercaria has asked and is still waiting. */
  request?: Dac7CollectionRequestDTO;
  years: readonly Dac7YearSummaryDTO[];
}

/** The annual report row for one reportable seller (operator export). */
export interface Dac7ReportRow {
  ownerType: Dac7OwnerType;
  ownerId: string;
  sellerKind: Dac7SellerKind;
  tin: string | null;
  tinCountry: string | null;
  vatNumber: string | null;
  dateOfBirth: string | null;
  businessRegistrationNumber: string | null;
  address: Dac7Address | null;
  financialAccountIdentifier: string | null;
  year: number;
  quarters: readonly Dac7QuarterDTO[];
  /** Listed so an operator can chase it before filing; such a row is flagged, never dropped. */
  missing: readonly string[];
}
