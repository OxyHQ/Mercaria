/**
 * DAC7 seller information and reporting (Council Directive (EU) 2021/514). See
 * `docs/dac7.md` and `docs/agent-rules/money.md`.
 *
 * ## Money
 *
 * Every amount is `bigint({ mode: 'number' })` minor units with a currency CHECK
 * from the shared tuple, and `assertSafeMoneyAmount` runs where one is built. The
 * quarterly totals are DERIVED from `orders` and `order_fee_outcomes`: they are
 * rebuilt idempotently and never edited, and nothing here writes the ledger or
 * moves an amount. Per currency, never converted — a report states the currency
 * the consideration was paid in.
 *
 * ## The one table with personal data
 *
 * `seller_tax_profiles` holds a TIN, a date of birth and a financial account
 * identifier. There is no application-level key (no new secret was approved), so
 * the protection is structural: the columns are in `PROTECTED_COLUMNS`, no API
 * returns them unmasked except to an operator export that writes an audit row
 * (`dac7_access_events`, append-only), and they are never logged.
 */

import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { createdAt, generatedId, timestamptz, updatedAt } from '@oxy.so/db';
import {
  DAC7_ACCESS_PURPOSES,
  DAC7_OWNER_TYPES,
  DAC7_REQUEST_ACTIONS,
  DAC7_REQUEST_STATUSES,
  DAC7_SELLER_KINDS,
} from '@mercaria/shared-types';
import { asEnumValues, checkOneOf, currencyChecks } from './columns';

/** `seller_tax_profiles` — who to report. One per seller (a person or a store). */
export const sellerTaxProfiles = pgTable(
  'seller_tax_profiles',
  {
    id: generatedId(),
    ownerType: text({ enum: asEnumValues(DAC7_OWNER_TYPES) }).notNull(),
    /** A store id or an Oxy account id — polymorphic by `owner_type`, no foreign key. */
    ownerId: text().notNull(),
    sellerKind: text({ enum: asEnumValues(DAC7_SELLER_KINDS) }).notNull(),
    /** PROTECTED. Tax identification number. */
    tin: text().notNull(),
    tinCountry: text().notNull(),
    vatNumber: text(),
    /** PROTECTED. An individual's date of birth. */
    dateOfBirth: date({ mode: 'string' }),
    /** An entity's business registration number. */
    businessRegistrationNumber: text(),
    addressLine1: text().notNull(),
    addressLine2: text(),
    addressCity: text().notNull(),
    addressRegion: text(),
    addressPostalCode: text().notNull(),
    addressCountry: text().notNull(),
    /** PROTECTED. The account the consideration is paid to. */
    financialAccountIdentifier: text().notNull(),
    providedAt: timestamptz().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('seller_tax_profiles_owner_key').on(t.ownerType, t.ownerId),
    checkOneOf('seller_tax_profiles_owner_type_check', t.ownerType, DAC7_OWNER_TYPES),
    checkOneOf('seller_tax_profiles_seller_kind_check', t.sellerKind, DAC7_SELLER_KINDS),
    // An individual is identified by a date of birth, an entity by a registration number.
    check(
      'seller_tax_profiles_identity_check',
      sql`(${t.sellerKind} = 'individual' and ${t.dateOfBirth} is not null)
        or (${t.sellerKind} = 'entity' and ${t.businessRegistrationNumber} is not null)`,
    ),
    check(
      'seller_tax_profiles_country_check',
      sql`length(${t.tinCountry}) = 2 and length(${t.addressCountry}) = 2`,
    ),
  ],
);

/**
 * `dac7_seller_quarters` — what a seller sold in one quarter, in one currency.
 * DERIVED; rebuilt by `services/dac7/rollup.service.ts`, never edited by hand.
 */
export const dac7SellerQuarters = pgTable(
  'dac7_seller_quarters',
  {
    id: generatedId(),
    ownerType: text({ enum: asEnumValues(DAC7_OWNER_TYPES) }).notNull(),
    ownerId: text().notNull(),
    year: integer().notNull(),
    quarter: integer().notNull(),
    /** The currency the seller was paid in (the order's shop currency). */
    currency: text().notNull(),
    /** Units of goods sold (order line quantities), in paid and later orders. */
    salesCount: integer().notNull(),
    /** Minor units: items, less discounts, plus shipping; before the marketplace fee, excluding tax. */
    considerationAmount: bigint({ mode: 'number' }).notNull(),
    /** Minor units: the marketplace fee the order's outcome decided (0 for FairCoin). */
    feesAmount: bigint({ mode: 'number' }).notNull(),
    computedAt: timestamptz().notNull(),
  },
  (t) => [
    uniqueIndex('dac7_seller_quarters_key').on(
      t.ownerType,
      t.ownerId,
      t.year,
      t.quarter,
      t.currency,
    ),
    checkOneOf('dac7_seller_quarters_owner_type_check', t.ownerType, DAC7_OWNER_TYPES),
    ...currencyChecks('dac7_seller_quarters', [t.currency]),
    check('dac7_seller_quarters_quarter_check', sql`${t.quarter} between 1 and 4`),
    check('dac7_seller_quarters_year_check', sql`${t.year} between 2023 and 2100`),
    check(
      'dac7_seller_quarters_amounts_check',
      sql`${t.salesCount} >= 0 and ${t.considerationAmount} >= 0 and ${t.feesAmount} >= 0`,
    ),
    index('dac7_seller_quarters_year_idx').on(t.year, t.ownerType, t.ownerId),
  ],
);

/**
 * `dac7_collection_requests` — the due-diligence workflow (Annex V, Section II.C).
 * An initial request and up to two reminders; closure or withholding only 60 days
 * after the request, and only after both reminders. The database says so.
 */
export const dac7CollectionRequests = pgTable(
  'dac7_collection_requests',
  {
    id: generatedId(),
    ownerType: text({ enum: asEnumValues(DAC7_OWNER_TYPES) }).notNull(),
    ownerId: text().notNull(),
    /** The reporting year the information is needed for. */
    year: integer().notNull(),
    status: text({ enum: asEnumValues(DAC7_REQUEST_STATUSES) })
      .notNull()
      .default('requested'),
    initialRequestAt: timestamptz().notNull(),
    firstReminderAt: timestamptz(),
    secondReminderAt: timestamptz(),
    providedAt: timestamptz(),
    action: text({ enum: asEnumValues(DAC7_REQUEST_ACTIONS) }),
    actionedAt: timestamptz(),
    actionedByOxyUserId: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('dac7_collection_requests_key').on(t.ownerType, t.ownerId, t.year),
    checkOneOf('dac7_collection_requests_owner_type_check', t.ownerType, DAC7_OWNER_TYPES),
    checkOneOf('dac7_collection_requests_status_check', t.status, DAC7_REQUEST_STATUSES),
    checkOneOf('dac7_collection_requests_action_check', t.action, DAC7_REQUEST_ACTIONS),
    // A second reminder needs a first, and reminders never precede the request.
    check(
      'dac7_collection_requests_reminders_check',
      sql`(${t.secondReminderAt} is null or ${t.firstReminderAt} is not null)
        and (${t.firstReminderAt} is null or ${t.firstReminderAt} >= ${t.initialRequestAt})
        and (${t.secondReminderAt} is null or ${t.secondReminderAt} >= ${t.firstReminderAt})`,
    ),
    // An action and its instant travel together, and `actioned` needs one. They are kept
    // after the seller provides the information: the history stays, only `status` moves.
    check(
      'dac7_collection_requests_action_pair_check',
      sql`(${t.action} is null) = (${t.actionedAt} is null)
        and (${t.status} <> 'actioned' or ${t.action} is not null)`,
    ),
    // THE 60-DAY RULE. An action needs both reminders and 60 full days since the request.
    check(
      'dac7_collection_requests_action_after_60_days_check',
      sql`${t.actionedAt} is null or (
        ${t.firstReminderAt} is not null
        and ${t.secondReminderAt} is not null
        and ${t.actionedAt} >= ${t.initialRequestAt} + interval '60 days'
      )`,
    ),
    check(
      'dac7_collection_requests_provided_check',
      sql`(${t.status} = 'provided') = (${t.providedAt} is not null)`,
    ),
    index('dac7_collection_requests_status_idx').on(t.status, t.initialRequestAt),
  ],
);

/** `dac7_access_events` — every time an operator read unmasked tax data. Append-only. */
export const dac7AccessEvents = pgTable(
  'dac7_access_events',
  {
    id: generatedId(),
    operatorOxyUserId: text().notNull(),
    purpose: text({ enum: asEnumValues(DAC7_ACCESS_PURPOSES) }).notNull(),
    /** The reporting year, and how many sellers' unmasked data the read returned. */
    year: integer().notNull(),
    sellersRead: integer().notNull(),
    /** For a single-seller read. */
    ownerType: text({ enum: asEnumValues(DAC7_OWNER_TYPES) }),
    ownerId: text(),
    createdAt: createdAt(),
  },
  (t) => [
    checkOneOf('dac7_access_events_purpose_check', t.purpose, DAC7_ACCESS_PURPOSES),
    checkOneOf('dac7_access_events_owner_type_check', t.ownerType, DAC7_OWNER_TYPES),
    check('dac7_access_events_sellers_read_check', sql`${t.sellersRead} >= 0`),
    index('dac7_access_events_operator_idx').on(t.operatorOxyUserId, t.createdAt.desc()),
  ],
);
