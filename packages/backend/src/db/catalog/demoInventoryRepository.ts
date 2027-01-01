/**
 * Demo, preview and test inventory reads (SEO M1).
 *
 * The flag is `is_demo` on `stores`, `listings` and `canonical_products`. This
 * module is the ONE place the question "is this listing demo data?" is answered
 * in SQL, so the SEO surface, the category counts, the price-history write and
 * the future merchant feed cannot hold two definitions of it.
 */

import { and, eq, inArray, sql } from 'drizzle-orm';
import { qualified } from '@oxy.so/db';
import type { DatabaseOrTransaction } from '../postgres.js';
import { listings } from '../schema/catalog.js';
import { offers } from '../schema/offers.js';
import { stores } from '../schema/stores.js';

/**
 * Is this listing demo, preview or test inventory (SEO M1)?
 *
 * `listings.is_demo` OR the owning store's `stores.is_demo`: flagging a store
 * withdraws everything it sells, including a listing created after the flag
 * was set, which is why the store is read here rather than copied onto each
 * listing at write time.
 */
export function listingIsDemoExpression() {
  return sql<boolean>`(
    ${qualified(listings.isDemo)}
    or exists (
      select 1 from ${stores}
      where ${qualified(stores.id)} = ${qualified(listings.storeId)}
        and ${qualified(stores.isDemo)}
    )
  )`;
}

/** The listing's demo state, or `undefined` when there is no such listing. */
export async function findListingIsDemo(
  db: DatabaseOrTransaction,
  listingId: string,
): Promise<boolean | undefined> {
  const [row] = await db
    .select({ isDemo: listingIsDemoExpression() })
    .from(listings)
    .where(eq(listings.id, listingId))
    .limit(1);
  return row?.isDemo;
}

/**
 * Which of these offers belong to a demo listing or a demo store.
 *
 * A REAL canonical product can carry an offer projected from a demo listing;
 * that offer must not reach the product's structured data or its price. An
 * external offer has no listing and is never returned.
 */
export async function findDemoOfferIds(
  db: DatabaseOrTransaction,
  offerIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (offerIds.length === 0) return new Set();
  const rows = await db
    .select({ id: offers.id })
    .from(offers)
    .innerJoin(listings, eq(listings.id, offers.listingId))
    .where(and(inArray(offers.id, [...offerIds]), listingIsDemoExpression()));
  return new Set(rows.map((row) => row.id));
}
