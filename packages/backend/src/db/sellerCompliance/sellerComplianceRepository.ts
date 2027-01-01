/**
 * Seller legal type, trader profiles and their audit trails (DSA Art. 30-32).
 *
 * The two LOGS (`seller_type_declarations`, `trader_verification_events`) and
 * `illegal_product_notices` are append-only at the database: this module only
 * inserts into them. The one place `seller_profiles.legal_type` is written is
 * `recordDeclaration`, inside the transaction that appends the log row, so the
 * mirror and its log cannot disagree.
 */

import { and, desc, eq, gt, inArray, notInArray, sql } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import type {
  SellerLegalType,
  SellerTypeDeclarationSource,
  TraderOwnerType,
  TraderVerificationEventKind,
  TraderVerificationMethod,
  TraderVerificationResult,
  TraderVerificationStatus,
} from '@mercaria/shared-types';
import { getTableColumns } from 'drizzle-orm';
import { publicColumns } from '@oxy.so/db/assert';
import { getDb, type DatabaseOrTransaction } from '../postgres.js';
import { PROTECTED_COLUMNS } from '../protectedColumns.js';
import { sellerProfiles } from '../schema/buyers.js';
import { listings } from '../schema/catalog.js';
import { orderItems, orders } from '../schema/orders.js';
import {
  illegalProductNotices,
  listingTraderSafety,
  sellerTypeDeclarations,
  traderProfiles,
  traderVerificationEvents,
} from '../schema/sellerCompliance.js';

export type TraderProfileRecord = InferSelectModel<typeof traderProfiles>;
/** A trader profile without the identification-document reference — what a public read may hold. */
export type TraderProfilePublicRecord = Omit<TraderProfileRecord, 'idDocumentRef'>;

/**
 * The trader's own and the operator's reads name every column, `idDocumentRef`
 * included, on purpose; a buyer-facing read uses {@link publicColumns} instead.
 */
const ALL_TRADER_COLUMNS = getTableColumns(traderProfiles);
export type SellerTypeDeclarationRecord = InferSelectModel<typeof sellerTypeDeclarations>;
export type ListingTraderSafetyRecord = InferSelectModel<typeof listingTraderSafety>;
export type IllegalProductNoticeRecord = InferSelectModel<typeof illegalProductNotices>;

/* ── declarations ─────────────────────────────────────────────────────────── */

export async function findLatestDeclaration(
  oxyUserId: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<SellerTypeDeclarationRecord | null> {
  const [row] = await db
    .select()
    .from(sellerTypeDeclarations)
    .where(eq(sellerTypeDeclarations.oxyUserId, oxyUserId))
    .orderBy(desc(sellerTypeDeclarations.createdAt), desc(sellerTypeDeclarations.id))
    .limit(1);
  return row ?? null;
}

export async function listDeclarations(
  oxyUserId: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<SellerTypeDeclarationRecord[]> {
  return db
    .select()
    .from(sellerTypeDeclarations)
    .where(eq(sellerTypeDeclarations.oxyUserId, oxyUserId))
    .orderBy(desc(sellerTypeDeclarations.createdAt), desc(sellerTypeDeclarations.id));
}

/**
 * Append one declaration and mirror it onto `seller_profiles`. The ONLY writer of
 * `seller_profiles.legal_type`; `seller-compliance-chokepoint.test.ts` fails the
 * build on a second one. The caller passes a transaction.
 */
export async function recordDeclaration(
  db: DatabaseOrTransaction,
  input: {
    oxyUserId: string;
    sellerType: SellerLegalType;
    previousType: SellerLegalType | null;
    source: SellerTypeDeclarationSource;
    termsVersion: string;
    actorOxyUserId?: string;
  },
): Promise<SellerTypeDeclarationRecord> {
  const [row] = await db
    .insert(sellerTypeDeclarations)
    .values({
      oxyUserId: input.oxyUserId,
      sellerType: input.sellerType,
      previousType: input.previousType,
      source: input.source,
      termsVersion: input.termsVersion,
      actorOxyUserId: input.actorOxyUserId ?? null,
    })
    .returning();
  await db
    .insert(sellerProfiles)
    .values({
      oxyUserId: input.oxyUserId,
      legalType: input.sellerType,
      legalTypeDeclaredAt: row.createdAt,
    })
    .onConflictDoUpdate({
      target: sellerProfiles.oxyUserId,
      set: {
        legalType: input.sellerType,
        legalTypeDeclaredAt: row.createdAt,
        // A fresh declaration answers a re-prompt.
        repromptRequiredAt: null,
        updatedAt: new Date(),
      },
    });
  return row;
}

/** Ask a private seller to re-declare. Idempotent: keeps the first stamp. */
export async function markRepromptRequired(
  oxyUserId: string,
  at: Date,
  db: DatabaseOrTransaction = getDb(),
): Promise<void> {
  await db
    .insert(sellerProfiles)
    .values({ oxyUserId, repromptRequiredAt: at })
    .onConflictDoUpdate({
      target: sellerProfiles.oxyUserId,
      set: {
        repromptRequiredAt: sql`coalesce(${sellerProfiles.repromptRequiredAt}, ${at})`,
        updatedAt: new Date(),
      },
    });
}

/** Paid sales and their consideration for one private seller in a calendar year. */
export async function countSellerPaidOrdersInYear(
  oxyUserId: string,
  year: number,
  db: DatabaseOrTransaction = getDb(),
): Promise<{ count: number }> {
  const from = new Date(Date.UTC(year, 0, 1));
  const to = new Date(Date.UTC(year + 1, 0, 1));
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(orders)
    .where(
      and(
        eq(orders.sellerType, 'user'),
        eq(orders.sellerOxyUserId, oxyUserId),
        notInArray(orders.status, ['pending_payment', 'cancelled']),
        sql`${orders.createdAt} >= ${from} and ${orders.createdAt} < ${to}`,
      ),
    );
  return { count: row?.count ?? 0 };
}

/* ── trader profiles ──────────────────────────────────────────────────────── */

export async function findTraderProfile(
  ownerType: TraderOwnerType,
  ownerId: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<TraderProfileRecord | null> {
  const [row] = await db
    .select(ALL_TRADER_COLUMNS)
    .from(traderProfiles)
    .where(and(eq(traderProfiles.ownerType, ownerType), eq(traderProfiles.ownerId, ownerId)))
    .limit(1);
  return row ?? null;
}

export async function findTraderProfileById(
  id: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<TraderProfileRecord | null> {
  const [row] = await db
    .select(ALL_TRADER_COLUMNS)
    .from(traderProfiles)
    .where(eq(traderProfiles.id, id))
    .limit(1);
  return row ?? null;
}

export async function findTraderProfilesByOwners(
  ownerType: TraderOwnerType,
  ownerIds: readonly string[],
  db: DatabaseOrTransaction = getDb(),
): Promise<TraderProfilePublicRecord[]> {
  if (ownerIds.length === 0) return [];
  return db
    .select(publicColumns(traderProfiles, PROTECTED_COLUMNS))
    .from(traderProfiles)
    .where(
      and(eq(traderProfiles.ownerType, ownerType), inArray(traderProfiles.ownerId, [...ownerIds])),
    );
}

export type TraderProfileWrite = Omit<
  typeof traderProfiles.$inferInsert,
  'id' | 'createdAt' | 'updatedAt' | 'ownerType' | 'ownerId'
>;

/** Insert or replace the seller-editable columns of a profile; never touches verification. */
export async function upsertTraderProfile(
  db: DatabaseOrTransaction,
  ownerType: TraderOwnerType,
  ownerId: string,
  values: TraderProfileWrite,
): Promise<TraderProfileRecord> {
  const [row] = await db
    .insert(traderProfiles)
    .values({ ownerType, ownerId, ...values })
    .onConflictDoUpdate({
      target: [traderProfiles.ownerType, traderProfiles.ownerId],
      set: { ...values, updatedAt: new Date() },
    })
    .returning();
  return row;
}

export async function setTraderStatus(
  db: DatabaseOrTransaction,
  id: string,
  patch: {
    status: TraderVerificationStatus;
    verificationMethod?: TraderVerificationMethod | null;
    verificationResult?: TraderVerificationResult | null;
    verifiedAt?: Date | null;
    correctionDueAt?: Date | null;
    relationshipEndedAt?: Date | null;
    retainUntil?: Date | null;
  },
): Promise<TraderProfileRecord> {
  const [row] = await db
    .update(traderProfiles)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(traderProfiles.id, id))
    .returning();
  return row;
}

export async function appendVerificationEvent(
  db: DatabaseOrTransaction,
  input: {
    traderProfileId: string;
    kind: TraderVerificationEventKind;
    actorKind: 'seller' | 'operator' | 'system';
    actorOxyUserId?: string;
    method?: TraderVerificationMethod;
    result?: TraderVerificationResult;
    detail?: string;
  },
): Promise<void> {
  await db.insert(traderVerificationEvents).values({
    traderProfileId: input.traderProfileId,
    kind: input.kind,
    actorKind: input.actorKind,
    actorOxyUserId: input.actorOxyUserId ?? null,
    method: input.method ?? null,
    result: input.result ?? null,
    detail: input.detail ?? null,
  });
}

export async function listVerificationEvents(
  traderProfileId: string,
  db: DatabaseOrTransaction = getDb(),
) {
  return db
    .select()
    .from(traderVerificationEvents)
    .where(eq(traderVerificationEvents.traderProfileId, traderProfileId))
    .orderBy(desc(traderVerificationEvents.createdAt), desc(traderVerificationEvents.id));
}

/** Profiles whose correction window has lapsed — candidates for suspension. */
export async function findLapsedCorrections(
  now: Date,
  db: DatabaseOrTransaction = getDb(),
): Promise<TraderProfileRecord[]> {
  return db
    .select(ALL_TRADER_COLUMNS)
    .from(traderProfiles)
    .where(
      and(
        eq(traderProfiles.status, 'correction_requested'),
        sql`${traderProfiles.correctionDueAt} is not null and ${traderProfiles.correctionDueAt} <= ${now}`,
      ),
    );
}

/* ── listing trader safety ────────────────────────────────────────────────── */

export async function findListingTraderSafety(
  listingId: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<ListingTraderSafetyRecord | null> {
  const [row] = await db
    .select()
    .from(listingTraderSafety)
    .where(eq(listingTraderSafety.listingId, listingId))
    .limit(1);
  return row ?? null;
}

export async function upsertListingTraderSafety(
  db: DatabaseOrTransaction,
  listingId: string,
  values: Omit<
    typeof listingTraderSafety.$inferInsert,
    'id' | 'listingId' | 'createdAt' | 'updatedAt'
  >,
): Promise<ListingTraderSafetyRecord> {
  const [row] = await db
    .insert(listingTraderSafety)
    .values({ listingId, ...values })
    .onConflictDoUpdate({
      target: listingTraderSafety.listingId,
      set: { ...values, updatedAt: new Date() },
    })
    .returning();
  return row;
}

/* ── illegal-product notices ──────────────────────────────────────────────── */

/**
 * Buyers of one listing since `since` — paid orders only. A guest or external
 * order has no Oxy account, so it is reported as not contactable.
 */
export async function findListingBuyers(
  listingId: string,
  since: Date,
  db: DatabaseOrTransaction = getDb(),
): Promise<{ orderId: string; buyerOxyUserId: string | null; purchasedAt: Date }[]> {
  return db
    .selectDistinct({
      orderId: orders.id,
      buyerOxyUserId: orders.buyerOxyUserId,
      purchasedAt: orders.createdAt,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(
      and(
        eq(orderItems.listingId, listingId),
        notInArray(orders.status, ['pending_payment', 'cancelled']),
        sql`${orders.createdAt} >= ${since}`,
      ),
    )
    .orderBy(desc(orders.createdAt));
}

export async function findListingForNotice(listingId: string, db: DatabaseOrTransaction = getDb()) {
  const [row] = await db
    .select({
      id: listings.id,
      title: listings.title,
      ownerType: listings.ownerType,
      oxyUserId: listings.oxyUserId,
      storeId: listings.storeId,
    })
    .from(listings)
    .where(eq(listings.id, listingId))
    .limit(1);
  return row ?? null;
}

export async function insertIllegalProductNotice(
  db: DatabaseOrTransaction,
  values: Omit<typeof illegalProductNotices.$inferInsert, 'id' | 'createdAt'>,
): Promise<IllegalProductNoticeRecord> {
  const [row] = await db.insert(illegalProductNotices).values(values).returning();
  return row;
}

/** Notices still inside their six months, newest first. */
export async function listActiveIllegalProductNotices(
  now: Date,
  db: DatabaseOrTransaction = getDb(),
): Promise<IllegalProductNoticeRecord[]> {
  return db
    .select()
    .from(illegalProductNotices)
    .where(gt(illegalProductNotices.expiresAt, now))
    .orderBy(desc(illegalProductNotices.publishedAt));
}

/** Trader safety facts for a page of listings, one query. */
export async function findListingTraderSafetyByListingIds(
  listingIds: readonly string[],
  db: DatabaseOrTransaction = getDb(),
): Promise<ListingTraderSafetyRecord[]> {
  if (listingIds.length === 0) return [];
  return db
    .select()
    .from(listingTraderSafety)
    .where(inArray(listingTraderSafety.listingId, [...listingIds]));
}

/** Trader profiles for the operator queue, oldest update first so nothing starves. */
export async function listTraderProfiles(
  filter: { status?: TraderVerificationStatus; limit: number },
  db: DatabaseOrTransaction = getDb(),
): Promise<TraderProfileRecord[]> {
  return db
    .select(ALL_TRADER_COLUMNS)
    .from(traderProfiles)
    .where(filter.status ? eq(traderProfiles.status, filter.status) : undefined)
    .orderBy(traderProfiles.updatedAt)
    .limit(filter.limit);
}
