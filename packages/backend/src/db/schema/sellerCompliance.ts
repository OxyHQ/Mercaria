/**
 * Seller legal type, trader identity and the audit trails behind them
 * (DSA Articles 30, 31 and 32; Omnibus Directive trader / private-seller
 * disclosure).
 *
 * ## What is append-only, and why
 *
 * `seller_type_declarations` and `trader_verification_events` are LOGS: a
 * seller's declaration and a verification decision are facts about a moment, and
 * a regulator asking "what did you know and when" is answered by the row, not by
 * a later edit. A trigger refuses UPDATE and DELETE, so the absence of
 * `updated_at` is enforced rather than hoped for. The current answer is the
 * latest row, mirrored on `seller_profiles.legal_type` by ONE writer
 * (`services/seller-compliance/declaration.service.ts`).
 *
 * ## What is NOT stored
 *
 * No identification document image. `id_document_ref` is an Oxy file id or an
 * eID reference, exactly as moderation evidence carries bare `fileId`s
 * (`docs/moderation.md`): Oxy owns the file, Mercaria records that one exists and
 * what verification concluded. Payment-account details are read from
 * `provider_accounts` (the Peable verdict), never copied here.
 *
 * ## Retention (Art. 30(5))
 *
 * `retain_until` is the end of the trading relationship plus six months. Nothing
 * deletes a row automatically (AGENTS.md: no auto-deletion); the sweep that
 * honours it is an audited operator action.
 */

import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { createdAt, generatedId, timestamptz, updatedAt } from '@oxy.so/db';
import {
  SELLER_LEGAL_TYPES,
  SELLER_TYPE_DECLARATION_SOURCES,
  TRADER_OWNER_TYPES,
  TRADER_VERIFICATION_EVENT_KINDS,
  TRADER_VERIFICATION_METHODS,
  TRADER_VERIFICATION_RESULTS,
  TRADER_VERIFICATION_STATUSES,
} from '@mercaria/shared-types';
import { asEnumValues, checkOneOf } from './columns';
import { listings } from './catalog';

/** `trader_verification_events.actor_kind`. */
export const TRADER_EVENT_ACTOR_KINDS = ['seller', 'operator', 'system'] as const;

const MAX_TEXT = 500;
const MAX_LONG_TEXT = 4_000;

/** `seller_type_declarations` — every declaration a person made, newest last. Append-only. */
export const sellerTypeDeclarations = pgTable(
  'seller_type_declarations',
  {
    id: generatedId(),
    /** An Oxy account id — no foreign key. */
    oxyUserId: text().notNull(),
    sellerType: text({ enum: asEnumValues(SELLER_LEGAL_TYPES) }).notNull(),
    /** What the seller was before this row; NULL on their first declaration. */
    previousType: text({ enum: asEnumValues(SELLER_LEGAL_TYPES) }),
    source: text({ enum: asEnumValues(SELLER_TYPE_DECLARATION_SOURCES) }).notNull(),
    /** The version of the Seller Terms shown when the seller declared. */
    termsVersion: text().notNull(),
    /** The operator, when `source = 'operator'`. An Oxy account id. */
    actorOxyUserId: text(),
    createdAt: createdAt(),
  },
  (t) => [
    checkOneOf('seller_type_declarations_seller_type_check', t.sellerType, SELLER_LEGAL_TYPES),
    checkOneOf('seller_type_declarations_previous_type_check', t.previousType, SELLER_LEGAL_TYPES),
    checkOneOf('seller_type_declarations_source_check', t.source, SELLER_TYPE_DECLARATION_SOURCES),
    check(
      'seller_type_declarations_operator_actor_check',
      sql`(${t.source} = 'operator') = (${t.actorOxyUserId} is not null)`,
    ),
    index('seller_type_declarations_user_created_at_idx').on(t.oxyUserId, t.createdAt.desc()),
  ],
);

/** `trader_profiles` — who a trader is and where their Art. 30 verification stands. */
export const traderProfiles = pgTable(
  'trader_profiles',
  {
    id: generatedId(),
    ownerType: text({ enum: asEnumValues(TRADER_OWNER_TYPES) }).notNull(),
    /** A store id or an Oxy account id — polymorphic by `owner_type`, no foreign key. */
    ownerId: text().notNull(),
    status: text({ enum: asEnumValues(TRADER_VERIFICATION_STATUSES) })
      .notNull()
      .default('draft'),
    legalName: text().notNull(),
    tradeName: text(),
    addressLine1: text().notNull(),
    addressLine2: text(),
    addressCity: text().notNull(),
    addressRegion: text(),
    addressPostalCode: text().notNull(),
    /** ISO 3166-1 alpha-2. */
    addressCountry: text().notNull(),
    phone: text().notNull(),
    email: text().notNull(),
    /** An Oxy file id or an eID reference. Never a document image. PROTECTED. */
    idDocumentRef: text().notNull(),
    registerName: text(),
    registerNumber: text(),
    /** The trader declares they are in no trade register (Art. 30(1)(d)). */
    noRegisterDeclared: boolean().notNull().default(false),
    /** Art. 30(1)(e): the self-certification, and when it was given. */
    productComplianceCertifiedAt: timestamptz(),
    verificationMethod: text({ enum: asEnumValues(TRADER_VERIFICATION_METHODS) }),
    verificationResult: text({ enum: asEnumValues(TRADER_VERIFICATION_RESULTS) }),
    verifiedAt: timestamptz(),
    /** After this, an unanswered correction request suspends consumer sales. */
    correctionDueAt: timestamptz(),
    /** When the trading relationship ended, if it has. */
    relationshipEndedAt: timestamptz(),
    /** `relationship_ended_at` + six months: the earliest the data may be deleted. */
    retainUntil: timestamptz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    checkOneOf('trader_profiles_owner_type_check', t.ownerType, TRADER_OWNER_TYPES),
    checkOneOf('trader_profiles_status_check', t.status, TRADER_VERIFICATION_STATUSES),
    checkOneOf(
      'trader_profiles_verification_method_check',
      t.verificationMethod,
      TRADER_VERIFICATION_METHODS,
    ),
    checkOneOf(
      'trader_profiles_verification_result_check',
      t.verificationResult,
      TRADER_VERIFICATION_RESULTS,
    ),
    // A register entry is both halves or neither, and "none" excludes an entry.
    check(
      'trader_profiles_register_check',
      sql`(${t.noRegisterDeclared} and ${t.registerName} is null and ${t.registerNumber} is null)
        or (not ${t.noRegisterDeclared} and ${t.registerName} is not null and ${t.registerNumber} is not null)
        or (not ${t.noRegisterDeclared} and ${t.registerName} is null and ${t.registerNumber} is null)`,
    ),
    // Method, result and date are recorded together or not at all.
    check(
      'trader_profiles_verification_trio_check',
      sql`(${t.verificationMethod} is null) = (${t.verificationResult} is null)
        and (${t.verificationMethod} is null) = (${t.verifiedAt} is null)`,
    ),
    // `verified` means an operator or check concluded the information is reliable.
    check(
      'trader_profiles_verified_reliable_check',
      sql`${t.status} <> 'verified' or ${t.verificationResult} = 'reliable'`,
    ),
    check(
      'trader_profiles_retention_check',
      sql`(${t.relationshipEndedAt} is null) = (${t.retainUntil} is null)`,
    ),
    check(
      'trader_profiles_text_length_check',
      sql`length(${t.legalName}) <= ${sql.raw(String(MAX_TEXT))}
        and length(${t.phone}) <= ${sql.raw(String(MAX_TEXT))}
        and length(${t.email}) <= ${sql.raw(String(MAX_TEXT))}`,
    ),
    uniqueIndex('trader_profiles_owner_key').on(t.ownerType, t.ownerId),
    index('trader_profiles_status_updated_at_idx').on(t.status, t.updatedAt.desc()),
  ],
);

/** `trader_verification_events` — every step of a trader's verification. Append-only. */
export const traderVerificationEvents = pgTable(
  'trader_verification_events',
  {
    id: generatedId(),
    traderProfileId: text()
      .notNull()
      .references(() => traderProfiles.id, { onDelete: 'restrict' }),
    kind: text({ enum: asEnumValues(TRADER_VERIFICATION_EVENT_KINDS) }).notNull(),
    actorKind: text({ enum: asEnumValues(TRADER_EVENT_ACTOR_KINDS) }).notNull(),
    /** An Oxy account id — NULL for `system`. */
    actorOxyUserId: text(),
    method: text({ enum: asEnumValues(TRADER_VERIFICATION_METHODS) }),
    result: text({ enum: asEnumValues(TRADER_VERIFICATION_RESULTS) }),
    /** What was asked or found, in the actor's words. */
    detail: text(),
    createdAt: createdAt(),
  },
  (t) => [
    checkOneOf('trader_verification_events_kind_check', t.kind, TRADER_VERIFICATION_EVENT_KINDS),
    checkOneOf(
      'trader_verification_events_actor_kind_check',
      t.actorKind,
      TRADER_EVENT_ACTOR_KINDS,
    ),
    checkOneOf('trader_verification_events_method_check', t.method, TRADER_VERIFICATION_METHODS),
    checkOneOf('trader_verification_events_result_check', t.result, TRADER_VERIFICATION_RESULTS),
    check(
      'trader_verification_events_detail_length_check',
      sql`${t.detail} is null or length(${t.detail}) <= ${sql.raw(String(MAX_LONG_TEXT))}`,
    ),
    index('trader_verification_events_profile_created_at_idx').on(
      t.traderProfileId,
      t.createdAt.desc(),
    ),
  ],
);

/** `listing_trader_safety` — the product-safety facts a trader states per listing. */
export const listingTraderSafety = pgTable(
  'listing_trader_safety',
  {
    id: generatedId(),
    listingId: text()
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    manufacturerName: text().notNull(),
    manufacturerContact: text().notNull(),
    euResponsiblePerson: text(),
    warnings: text(),
    safetyInformation: text(),
    productIdentifiers: text().array().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('listing_trader_safety_listing_id_key').on(t.listingId),
    check(
      'listing_trader_safety_identifiers_present_check',
      sql`array_length(${t.productIdentifiers}, 1) >= 1`,
    ),
    check(
      'listing_trader_safety_text_length_check',
      sql`length(${t.manufacturerName}) <= ${sql.raw(String(MAX_TEXT))}
        and length(${t.manufacturerContact}) <= ${sql.raw(String(MAX_TEXT))}
        and (${t.warnings} is null or length(${t.warnings}) <= ${sql.raw(String(MAX_LONG_TEXT))})
        and (${t.safetyInformation} is null or length(${t.safetyInformation}) <= ${sql.raw(String(MAX_LONG_TEXT))})`,
    ),
  ],
);

/**
 * `illegal_product_notices` — the public notice of Art. 32(2), for when buyers
 * could not all be contacted. Append-only: a notice is published once and stays
 * up six months; its title and trader name are SNAPSHOTS, because the listing
 * may be removed afterwards.
 */
export const illegalProductNotices = pgTable(
  'illegal_product_notices',
  {
    id: generatedId(),
    /** The listing the notice is about — no foreign key: the listing may be deleted. */
    listingId: text().notNull(),
    productTitle: text().notNull(),
    traderName: text().notNull(),
    reason: text().notNull(),
    redress: text().notNull(),
    /** How many buyers of the listing in the look-back window there were. */
    buyersFound: integer().notNull(),
    /** How many of them an operator told directly. */
    buyersNotified: integer().notNull(),
    operatorOxyUserId: text().notNull(),
    publishedAt: timestamptz().notNull(),
    expiresAt: timestamptz().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'illegal_product_notices_counts_check',
      sql`${t.buyersFound} >= ${t.buyersNotified} and ${t.buyersNotified} >= 0`,
    ),
    check('illegal_product_notices_window_check', sql`${t.expiresAt} > ${t.publishedAt}`),
    index('illegal_product_notices_expires_at_idx').on(t.expiresAt.desc()),
    index('illegal_product_notices_listing_id_idx').on(t.listingId),
  ],
);
