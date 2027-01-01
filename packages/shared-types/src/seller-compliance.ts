/**
 * Seller legal type and trader identity (DSA Articles 30, 31 and 32; the
 * Omnibus Directive's "trader or private seller" disclosure).
 *
 * Three facts, kept apart on purpose:
 *
 *  - the seller's DECLARATION — trader or private seller — an append-only log,
 *    of which the latest row is the current answer;
 *  - the TRADER PROFILE — who the trader is, what we collected and whether it
 *    was verified. Only a trader has one;
 *  - the PUBLIC IDENTITY — the subset a buyer is shown, never the
 *    identification document reference or the verification trail.
 *
 * A store is always a trader: it has a profile and no declaration.
 */

/** What a seller declares themselves to be when they sell. */
export const SELLER_LEGAL_TYPES = ['trader', 'private'] as const;
export type SellerLegalType = (typeof SELLER_LEGAL_TYPES)[number];

/** Where a declaration came from. `operator` is a correction by Mercaria staff, audited. */
export const SELLER_TYPE_DECLARATION_SOURCES = [
  'first_listing',
  'settings',
  'reprompt',
  'operator',
] as const;
export type SellerTypeDeclarationSource = (typeof SELLER_TYPE_DECLARATION_SOURCES)[number];

/** Whose trader profile this is: a person's Oxy account or a store. */
export const TRADER_OWNER_TYPES = ['user', 'store'] as const;
export type TraderOwnerType = (typeof TRADER_OWNER_TYPES)[number];

/**
 * Where a trader stands in DSA Article 30 verification.
 *
 * Only `verified` may publish new offers to consumers. `suspended` also stops
 * checkout on offers already live.
 */
export const TRADER_VERIFICATION_STATUSES = [
  'draft',
  'pending',
  'verified',
  'correction_requested',
  'suspended',
] as const;
export type TraderVerificationStatus = (typeof TRADER_VERIFICATION_STATUSES)[number];

/** How the information was checked (Art. 30(2): official databases, or supporting documents). */
export const TRADER_VERIFICATION_METHODS = [
  'official_database',
  'supporting_documents',
  'eid',
  'manual_review',
] as const;
export type TraderVerificationMethod = (typeof TRADER_VERIFICATION_METHODS)[number];

export const TRADER_VERIFICATION_RESULTS = ['reliable', 'unreliable', 'inconclusive'] as const;
export type TraderVerificationResult = (typeof TRADER_VERIFICATION_RESULTS)[number];

/** The audit trail's verbs. */
export const TRADER_VERIFICATION_EVENT_KINDS = [
  'submitted',
  'verified',
  'correction_requested',
  'corrected',
  'suspended',
  'reinstated',
  'relationship_ended',
] as const;
export type TraderVerificationEventKind = (typeof TRADER_VERIFICATION_EVENT_KINDS)[number];

/** Why a seller may not put a NEW offer on sale to consumers right now. */
export const SELLER_PUBLISH_BLOCKS = [
  'seller_type_declaration_required',
  'seller_type_reprompt_required',
  'trader_verification_required',
  'trader_suspended',
  /** DAC7: the seller did not provide the tax information asked for, and the 60 days are over. */
  'dac7_information_required',
] as const;
export type SellerPublishBlock = (typeof SELLER_PUBLISH_BLOCKS)[number];

/** Months the data is kept after the relationship ends (Art. 30(5)). */
export const TRADER_RETENTION_MONTHS_AFTER_RELATIONSHIP = 6;

/** Days a trader has to answer a correction request before consumer sales are suspended. */
export const TRADER_CORRECTION_WINDOW_DAYS = 14;

/** A postal address, no recipient: where the trader is established. */
export interface TraderAddress {
  line1: string;
  line2?: string;
  city: string;
  region?: string;
  postalCode: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
}

/** A trade-register entry, or the explicit declaration that the trader has none. */
export type TraderRegister = { none: false; name: string; number: string } | { none: true };

/** What a trader submits. */
export interface TraderProfileInput {
  legalName: string;
  tradeName?: string;
  address: TraderAddress;
  phone: string;
  email: string;
  /**
   * A reference to the identification document (an Oxy file id) or to an
   * electronic identification (Regulation (EU) 910/2014). Never the image.
   */
  idDocumentRef: string;
  register: TraderRegister;
  /** The Art. 30(1)(e) self-certification: only products compliant with Union law. */
  productComplianceCertified: boolean;
}

/** The trader's own view of their profile. */
export interface TraderProfileDTO {
  ownerType: TraderOwnerType;
  ownerId: string;
  status: TraderVerificationStatus;
  legalName: string;
  tradeName?: string;
  address: TraderAddress;
  phone: string;
  email: string;
  idDocumentRef: string;
  register: TraderRegister;
  productComplianceCertifiedAt?: string;
  verification?: {
    method: TraderVerificationMethod;
    result: TraderVerificationResult;
    verifiedAt: string;
  };
  /** Set when a correction was requested: after this, consumer sales are suspended. */
  correctionDueAt?: string;
  /** What is still missing before the profile can be submitted. */
  missing: readonly string[];
  updatedAt: string;
}

/** What a buyer sees about a trader (DSA Art. 31), on the listing or one click away. */
export interface PublicTraderIdentity {
  legalName: string;
  tradeName?: string;
  address: TraderAddress;
  phone: string;
  email: string;
  register: TraderRegister;
}

/** What a seller's declaration and standing look like to the seller. */
export interface SellerComplianceStatus {
  sellerType: SellerLegalType | null;
  declaredAt?: string;
  /** A private seller whose activity suggests trading must re-declare. */
  repromptRequired: boolean;
  trader?: TraderProfileDTO;
}

export interface DeclareSellerTypeInput {
  sellerType: SellerLegalType;
  /** The version of the Seller Terms the seller was shown when declaring. */
  termsVersion: string;
}

/** One row of the declaration audit log. */
export interface SellerTypeDeclarationDTO {
  id: string;
  sellerType: SellerLegalType;
  previousType?: SellerLegalType;
  source: SellerTypeDeclarationSource;
  termsVersion: string;
  declaredAt: string;
}

/** Product-safety facts a trader supplies per listing (Art. 31(1)(b), GPSR). */
export interface ListingTraderSafetyInput {
  manufacturerName: string;
  manufacturerContact: string;
  /** The responsible person in the Union, where the manufacturer is established outside it. */
  euResponsiblePerson?: string;
  warnings?: string;
  safetyInformation?: string;
  /** GTIN, model, batch or serial: whatever identifies the product. */
  productIdentifiers: readonly string[];
}

export interface ListingTraderSafetyDTO extends ListingTraderSafetyInput {
  listingId: string;
  updatedAt: string;
}

/** A buyer of a listing, as an operator sees it when acting on an illegal-product notice. */
export interface ListingBuyerContactDTO {
  orderId: string;
  /** Absent for a guest or external-origin order, which has no Oxy account to write to. */
  buyerOxyUserId?: string;
  /** Whether Mercaria holds a way to reach this buyer directly. */
  contactable: boolean;
  purchasedAt: string;
}

/** The public six-month notice (Art. 32(2)). */
export interface IllegalProductNoticeDTO {
  id: string;
  listingId: string;
  productTitle: string;
  traderName: string;
  reason: string;
  redress: string;
  publishedAt: string;
  /** Six months after publication. */
  expiresAt: string;
}

/** Months a public illegal-product notice stays up, and the look-back for buyers. */
export const ILLEGAL_PRODUCT_NOTICE_MONTHS = 6;
