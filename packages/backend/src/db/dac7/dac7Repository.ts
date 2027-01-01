/**
 * DAC7 tax profiles, quarterly totals, the collection workflow and the access audit.
 * See `docs/dac7.md`.
 *
 * Reads that leave the operator desk unmasked name their columns; every seller-facing
 * or bulk read uses `publicColumns`, whose row type has no TIN, date of birth or
 * account identifier. `dac7_access_events` is append-only.
 */

import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import { getTableColumns } from 'drizzle-orm';
import { publicColumns } from '@oxy.so/db/assert';
import type { Dac7AccessPurpose, Dac7OwnerType } from '@mercaria/shared-types';
import { getDb, type DatabaseOrTransaction } from '../postgres.js';
import { PROTECTED_COLUMNS } from '../protectedColumns.js';
import { orderFeeOutcomes } from '../schema/feeOutcomes.js';
import { orderItems, orders } from '../schema/orders.js';
import {
  dac7AccessEvents,
  dac7CollectionRequests,
  dac7SellerQuarters,
  sellerTaxProfiles,
} from '../schema/dac7.js';

export type TaxProfileRecord = InferSelectModel<typeof sellerTaxProfiles>;
export type TaxProfilePublicRecord = Omit<
  TaxProfileRecord,
  'tin' | 'dateOfBirth' | 'financialAccountIdentifier'
>;
export type QuarterRecord = InferSelectModel<typeof dac7SellerQuarters>;
export type CollectionRequestRecord = InferSelectModel<typeof dac7CollectionRequests>;

const ALL_PROFILE_COLUMNS = getTableColumns(sellerTaxProfiles);

/* ── profiles ─────────────────────────────────────────────────────────────── */

/** The seller's OWN profile, unmasked, for the service to mask. Never returned as-is. */
export async function findTaxProfile(
  ownerType: Dac7OwnerType,
  ownerId: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<TaxProfileRecord | null> {
  const [row] = await db
    .select(ALL_PROFILE_COLUMNS)
    .from(sellerTaxProfiles)
    .where(and(eq(sellerTaxProfiles.ownerType, ownerType), eq(sellerTaxProfiles.ownerId, ownerId)))
    .limit(1);
  return row ?? null;
}

/** Which of these sellers have a profile — existence only, no identifiers. */
export async function findOwnersWithTaxProfile(
  ownerType: Dac7OwnerType,
  ownerIds: readonly string[],
  db: DatabaseOrTransaction = getDb(),
): Promise<Set<string>> {
  if (ownerIds.length === 0) return new Set();
  const rows: TaxProfilePublicRecord[] = await db
    .select(publicColumns(sellerTaxProfiles, PROTECTED_COLUMNS))
    .from(sellerTaxProfiles)
    .where(
      and(
        eq(sellerTaxProfiles.ownerType, ownerType),
        inArray(sellerTaxProfiles.ownerId, [...ownerIds]),
      ),
    );
  return new Set(rows.map((row) => row.ownerId));
}

export async function upsertTaxProfile(
  db: DatabaseOrTransaction,
  ownerType: Dac7OwnerType,
  ownerId: string,
  values: Omit<
    typeof sellerTaxProfiles.$inferInsert,
    'id' | 'ownerType' | 'ownerId' | 'createdAt' | 'updatedAt'
  >,
): Promise<TaxProfileRecord> {
  const [row] = await db
    .insert(sellerTaxProfiles)
    .values({ ownerType, ownerId, ...values })
    .onConflictDoUpdate({
      target: [sellerTaxProfiles.ownerType, sellerTaxProfiles.ownerId],
      set: { ...values, updatedAt: new Date() },
    })
    .returning(ALL_PROFILE_COLUMNS);
  return row;
}

/** The operator export's read: every profile of these sellers, unmasked. The caller audits it. */
export async function findTaxProfilesForReport(
  owners: readonly { ownerType: Dac7OwnerType; ownerId: string }[],
  db: DatabaseOrTransaction = getDb(),
): Promise<TaxProfileRecord[]> {
  if (owners.length === 0) return [];
  const rows = await db
    .select(ALL_PROFILE_COLUMNS)
    .from(sellerTaxProfiles)
    .where(inArray(sellerTaxProfiles.ownerId, [...new Set(owners.map((owner) => owner.ownerId))]));
  const wanted = new Set(owners.map((owner) => `${owner.ownerType}:${owner.ownerId}`));
  return rows.filter((row) => wanted.has(`${row.ownerType}:${row.ownerId}`));
}

/* ── quarterly totals ─────────────────────────────────────────────────────── */

export interface QuarterAggregate {
  ownerType: Dac7OwnerType;
  ownerId: string;
  quarter: 1 | 2 | 3 | 4;
  currency: string;
  salesCount: number;
  considerationAmount: number;
  feesAmount: number;
}

const COUNTED_STATUSES = [
  'paid',
  'processing',
  'shipped',
  'delivered',
  'digitally_delivered',
  'partially_refunded',
] as const;

/**
 * What every seller sold in `year`, per quarter and currency, from `orders`.
 *
 * Consideration = items, less discounts, plus shipping, before the marketplace fee and
 * excluding tax, in the order's SHOP currency (the currency the seller is paid in): no
 * conversion happens. A wholly refunded or cancelled order is not counted; a partly
 * refunded one is, at its gross value (the report states it).
 */
export async function aggregateOrdersForYear(
  year: number,
  db: DatabaseOrTransaction = getDb(),
): Promise<QuarterAggregate[]> {
  const from = new Date(Date.UTC(year, 0, 1));
  const to = new Date(Date.UTC(year + 1, 0, 1));
  const ownerType = sql<Dac7OwnerType>`case when ${orders.sellerType} = 'store' then 'store' else 'user' end`;
  const ownerId = sql<string>`case when ${orders.sellerType} = 'store' then ${orders.storeId} else ${orders.sellerOxyUserId} end`;
  const quarter = sql<number>`extract(quarter from ${orders.createdAt} at time zone 'UTC')::int`;

  const lines = db
    .select({
      orderId: orderItems.orderId,
      units: sql<number>`sum(${orderItems.quantity})::int`.as('units'),
    })
    .from(orderItems)
    .groupBy(orderItems.orderId)
    .as('lines');

  const rows = await db
    .select({
      ownerType,
      ownerId,
      quarter,
      currency: orders.totalsSubtotalShopCurrency,
      salesCount: sql<number>`coalesce(sum(${lines.units}), 0)::int`,
      considerationAmount: sql<number>`coalesce(sum(${orders.totalsSubtotalShopAmount} - ${orders.totalsDiscountTotalShopAmount} + ${orders.totalsShippingShopAmount}), 0)::bigint`,
    })
    .from(orders)
    .leftJoin(lines, eq(lines.orderId, orders.id))
    .where(
      and(
        inArray(orders.status, [...COUNTED_STATUSES]),
        sql`${orders.createdAt} >= ${from} and ${orders.createdAt} < ${to}`,
        inArray(orders.sellerType, ['user', 'store']),
        sql`(case when ${orders.sellerType} = 'store' then ${orders.storeId} else ${orders.sellerOxyUserId} end) is not null`,
      ),
    )
    .groupBy(ownerType, ownerId, quarter, orders.totalsSubtotalShopCurrency);

  const fees = await db
    .select({
      ownerType,
      ownerId,
      quarter,
      currency: orderFeeOutcomes.feeCurrency,
      feesAmount: sql<number>`coalesce(sum(${orderFeeOutcomes.feeAmount}), 0)::bigint`,
    })
    .from(orderFeeOutcomes)
    .innerJoin(orders, eq(orders.id, orderFeeOutcomes.orderId))
    .where(
      and(
        inArray(orders.status, [...COUNTED_STATUSES]),
        sql`${orders.createdAt} >= ${from} and ${orders.createdAt} < ${to}`,
        inArray(orders.sellerType, ['user', 'store']),
        sql`(case when ${orders.sellerType} = 'store' then ${orders.storeId} else ${orders.sellerOxyUserId} end) is not null`,
      ),
    )
    .groupBy(ownerType, ownerId, quarter, orderFeeOutcomes.feeCurrency);

  const merged = new Map<string, QuarterAggregate>();
  const key = (o: string, id: string, q: number, c: string) => `${o}:${id}:${q}:${c}`;
  for (const row of rows) {
    merged.set(key(row.ownerType, row.ownerId, row.quarter, row.currency), {
      ownerType: row.ownerType,
      ownerId: row.ownerId,
      quarter: row.quarter as 1 | 2 | 3 | 4,
      currency: row.currency,
      salesCount: Number(row.salesCount),
      considerationAmount: Number(row.considerationAmount),
      feesAmount: 0,
    });
  }
  for (const row of fees) {
    const k = key(row.ownerType, row.ownerId, row.quarter, row.currency);
    const existing = merged.get(k);
    if (existing) existing.feesAmount = Number(row.feesAmount);
    else {
      // A fee in a currency the seller sold nothing in: its own row, so it is never
      // added to an amount of a different currency.
      merged.set(k, {
        ownerType: row.ownerType,
        ownerId: row.ownerId,
        quarter: row.quarter as 1 | 2 | 3 | 4,
        currency: row.currency,
        salesCount: 0,
        considerationAmount: 0,
        feesAmount: Number(row.feesAmount),
      });
    }
  }
  return [...merged.values()];
}

/** Replace one year's derived rows with a fresh aggregate, in the caller's transaction. */
export async function replaceQuartersForYear(
  db: DatabaseOrTransaction,
  year: number,
  rows: readonly QuarterAggregate[],
  computedAt: Date,
): Promise<void> {
  await db.delete(dac7SellerQuarters).where(eq(dac7SellerQuarters.year, year));
  if (rows.length === 0) return;
  for (let i = 0; i < rows.length; i += 500) {
    await db
      .insert(dac7SellerQuarters)
      .values(rows.slice(i, i + 500).map((row) => ({ ...row, year, computedAt })));
  }
}

export async function findQuartersForSeller(
  ownerType: Dac7OwnerType,
  ownerId: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<QuarterRecord[]> {
  return db
    .select()
    .from(dac7SellerQuarters)
    .where(
      and(eq(dac7SellerQuarters.ownerType, ownerType), eq(dac7SellerQuarters.ownerId, ownerId)),
    )
    .orderBy(asc(dac7SellerQuarters.year), asc(dac7SellerQuarters.quarter));
}

export async function findQuartersForYear(
  year: number,
  db: DatabaseOrTransaction = getDb(),
): Promise<QuarterRecord[]> {
  return db
    .select()
    .from(dac7SellerQuarters)
    .where(eq(dac7SellerQuarters.year, year))
    .orderBy(
      asc(dac7SellerQuarters.ownerType),
      asc(dac7SellerQuarters.ownerId),
      asc(dac7SellerQuarters.quarter),
    );
}

/* ── collection requests ──────────────────────────────────────────────────── */

export async function findRequest(
  ownerType: Dac7OwnerType,
  ownerId: string,
  year: number,
  db: DatabaseOrTransaction = getDb(),
): Promise<CollectionRequestRecord | null> {
  const [row] = await db
    .select()
    .from(dac7CollectionRequests)
    .where(
      and(
        eq(dac7CollectionRequests.ownerType, ownerType),
        eq(dac7CollectionRequests.ownerId, ownerId),
        eq(dac7CollectionRequests.year, year),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function findOpenRequestsForOwner(
  ownerType: Dac7OwnerType,
  ownerId: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<CollectionRequestRecord[]> {
  return db
    .select()
    .from(dac7CollectionRequests)
    .where(
      and(
        eq(dac7CollectionRequests.ownerType, ownerType),
        eq(dac7CollectionRequests.ownerId, ownerId),
        inArray(dac7CollectionRequests.status, ['requested', 'actioned']),
      ),
    )
    .orderBy(asc(dac7CollectionRequests.year));
}

export async function insertRequest(
  db: DatabaseOrTransaction,
  values: { ownerType: Dac7OwnerType; ownerId: string; year: number; initialRequestAt: Date },
): Promise<CollectionRequestRecord | null> {
  const [row] = await db
    .insert(dac7CollectionRequests)
    .values(values)
    .onConflictDoNothing()
    .returning();
  return row ?? null;
}

export async function listRequests(
  filter: { status?: 'requested' | 'provided' | 'actioned'; year?: number },
  db: DatabaseOrTransaction = getDb(),
): Promise<CollectionRequestRecord[]> {
  return db
    .select()
    .from(dac7CollectionRequests)
    .where(
      and(
        filter.status ? eq(dac7CollectionRequests.status, filter.status) : undefined,
        filter.year ? eq(dac7CollectionRequests.year, filter.year) : undefined,
      ),
    )
    .orderBy(asc(dac7CollectionRequests.initialRequestAt));
}

export async function setReminder(
  db: DatabaseOrTransaction,
  id: string,
  which: 'first' | 'second',
  at: Date,
): Promise<boolean> {
  const column = which === 'first' ? 'firstReminderAt' : 'secondReminderAt';
  const guard =
    which === 'first'
      ? sql`${dac7CollectionRequests.firstReminderAt} is null`
      : sql`${dac7CollectionRequests.firstReminderAt} is not null and ${dac7CollectionRequests.secondReminderAt} is null`;
  const rows = await db
    .update(dac7CollectionRequests)
    .set({ [column]: at, updatedAt: at })
    .where(
      and(eq(dac7CollectionRequests.id, id), eq(dac7CollectionRequests.status, 'requested'), guard),
    )
    .returning({ id: dac7CollectionRequests.id });
  return rows.length > 0;
}

export async function markRequestActioned(
  db: DatabaseOrTransaction,
  id: string,
  values: { action: 'restrict_sales' | 'close'; actionedAt: Date; operatorOxyUserId: string },
): Promise<boolean> {
  const rows = await db
    .update(dac7CollectionRequests)
    .set({
      status: 'actioned',
      action: values.action,
      actionedAt: values.actionedAt,
      actionedByOxyUserId: values.operatorOxyUserId,
      updatedAt: values.actionedAt,
    })
    .where(and(eq(dac7CollectionRequests.id, id), eq(dac7CollectionRequests.status, 'requested')))
    .returning({ id: dac7CollectionRequests.id });
  return rows.length > 0;
}

/** The seller provided their information: every open request of theirs is answered. */
export async function markRequestsProvided(
  db: DatabaseOrTransaction,
  ownerType: Dac7OwnerType,
  ownerId: string,
  at: Date,
): Promise<number> {
  const rows = await db
    .update(dac7CollectionRequests)
    .set({ status: 'provided', providedAt: at, updatedAt: at })
    .where(
      and(
        eq(dac7CollectionRequests.ownerType, ownerType),
        eq(dac7CollectionRequests.ownerId, ownerId),
        inArray(dac7CollectionRequests.status, ['requested', 'actioned']),
      ),
    )
    .returning({ id: dac7CollectionRequests.id });
  return rows.length;
}

/** Sellers whose sales an operator has stopped for want of DAC7 information. */
export async function findActionedOwners(
  ownerKeys: readonly { ownerType: Dac7OwnerType; ownerId: string }[],
  db: DatabaseOrTransaction = getDb(),
): Promise<string[]> {
  if (ownerKeys.length === 0) return [];
  const rows = await db
    .select({
      ownerType: dac7CollectionRequests.ownerType,
      ownerId: dac7CollectionRequests.ownerId,
    })
    .from(dac7CollectionRequests)
    .where(
      and(
        eq(dac7CollectionRequests.status, 'actioned'),
        isNotNull(dac7CollectionRequests.actionedAt),
        inArray(
          dac7CollectionRequests.ownerId,
          ownerKeys.map((key) => key.ownerId),
        ),
      ),
    );
  const wanted = new Set(ownerKeys.map((key) => `${key.ownerType}:${key.ownerId}`));
  return rows.map((row) => `${row.ownerType}:${row.ownerId}`).filter((key) => wanted.has(key));
}

/* ── the access audit ─────────────────────────────────────────────────────── */

export async function recordAccess(
  db: DatabaseOrTransaction,
  values: {
    operatorOxyUserId: string;
    purpose: Dac7AccessPurpose;
    year: number;
    sellersRead: number;
    ownerType?: Dac7OwnerType;
    ownerId?: string;
  },
): Promise<void> {
  await db.insert(dac7AccessEvents).values({
    operatorOxyUserId: values.operatorOxyUserId,
    purpose: values.purpose,
    year: values.year,
    sellersRead: values.sellersRead,
    ownerType: values.ownerType ?? null,
    ownerId: values.ownerId ?? null,
  });
}
