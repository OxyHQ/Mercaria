/**
 * Stage `reference_promotion` — a seeded draft becomes shopper-visible once
 * there is something to compare on it (ADR 0014 D3).
 *
 * `reference_products` mints DRAFTS, which no shopper sees
 * (`SHOPPER_VISIBLE_CATALOG_STATUSES`). A reference record with a name, a
 * photo and no price anywhere is a catalogue entry, not a comparison, and a
 * page full of them is noise. So a draft is promoted only when ALL hold:
 *
 * 1. `reference_products` minted it — the page reads that stage's own APPLY
 *    records, so a provisional draft minted from a seller's listing is never
 *    examined here (its review is #59's);
 * 2. it is still a `draft` (an operator who suppressed or activated it has
 *    decided already);
 * 3. one of its variants still holds an ACTIVE identifier, or — for a
 *    source-anchored product (ADR 0016) — an ACTIVE source link;
 * 4. at least one ACTIVE offer of it carries a price — a price is persisted
 *    on an offer only under the source's `display_price` right, so this is
 *    "a price somebody may be shown";
 * 5. it SHOWS at least one image (an active `canonical_images` row holding an
 *    Oxy file) — Mercaria accepts no product without one, and its imagery is
 *    copied after the observation is attached, so a draft waits here
 *    (`promotion_awaiting_image`) until the copy lands. The exception is a
 *    product seeded ONLY from scraped storefronts (the legal ruling): their
 *    photographs are not Mercaria's to keep, so the image never arrives and the
 *    product is promoted without one and renders the "no authorized photo"
 *    state until its store joins or provides an authorized feed.
 *
 * Promotion goes through `updateCanonicalProduct` via the writer, which stamps
 * the review. A dry run reports what it would promote.
 */

import { and, asc, eq, gt, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import { getDb } from '../../../db/postgres.js';
import { catalogBackfillRecords } from '../../../db/schema/backfill.js';
import {
  canonicalImages,
  canonicalProducts,
  canonicalVariants,
  canonicalVariantSourceLinks,
  productIdentifiers,
} from '../../../db/schema/canonicalCatalog.js';
import { offers } from '../../../db/schema/offers.js';
import { sourceRecords } from '../../../db/schema/provenance.js';
import { catalogSourceConfigs } from '../../../db/schema/ingestion.js';
import { SCRAPED_STOREFRONT_PROVIDERS } from '../../open-data/scraped-content.js';
import {
  examineAll,
  type StageContext,
  type StagePageResult,
  type SubjectVerdict,
} from '../stage-context.js';

export async function runReferencePromotionPage(context: StageContext): Promise<StagePageResult> {
  const db = getDb();
  const keyset: SQL | undefined =
    context.cursor === null ? undefined : gt(canonicalProducts.id, context.cursor);

  // Rules 1 and 2 as the page: drafts this stage's sibling minted under APPLY.
  const rows = await db
    .selectDistinct({ id: canonicalProducts.id })
    .from(catalogBackfillRecords)
    .innerJoin(
      canonicalProducts,
      eq(canonicalProducts.id, catalogBackfillRecords.canonicalProductId),
    )
    .where(
      and(
        eq(catalogBackfillRecords.stage, 'reference_products'),
        eq(catalogBackfillRecords.mode, 'apply'),
        eq(catalogBackfillRecords.reasonCode, 'reference_product_minted'),
        eq(canonicalProducts.status, 'draft'),
        keyset,
      ),
    )
    .orderBy(asc(canonicalProducts.id))
    .limit(context.limit);

  const counters = await examineAll(
    context,
    rows,
    (row) => ({ kind: 'canonical_product', canonicalProductId: row.id }),
    (row) => decideProduct(context, row.id),
  );
  return {
    counters,
    nextCursor: rows.length < context.limit ? null : (rows[rows.length - 1]?.id ?? null),
  };
}

async function decideProduct(context: StageContext, productId: string): Promise<SubjectVerdict> {
  const db = getDb();
  const variantIds = (
    await db
      .select({ id: canonicalVariants.id })
      .from(canonicalVariants)
      .where(eq(canonicalVariants.productId, productId))
  ).map((row) => row.id);
  if (variantIds.length === 0) {
    return {
      reasonCode: 'promotion_awaiting_offer',
      detail: `product ${productId} has no variant`,
    };
  }

  // Rule 3: an active GTIN, or (ADR 0016) an active source link — a
  // source-anchored product's identity is the observation it is linked to.
  const [identifier] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(productIdentifiers)
    .where(
      and(
        inArray(productIdentifiers.variantId, variantIds),
        eq(productIdentifiers.status, 'active'),
      ),
    );
  const [anchor] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(canonicalVariantSourceLinks)
    .where(
      and(
        inArray(canonicalVariantSourceLinks.variantId, variantIds),
        eq(canonicalVariantSourceLinks.status, 'active'),
      ),
    );
  if ((identifier?.count ?? 0) === 0 && (anchor?.count ?? 0) === 0) {
    return {
      reasonCode: 'promotion_awaiting_offer',
      detail: `product ${productId} holds no active identifier or source link`,
    };
  }

  // Rule 4.
  const [priced] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(offers)
    .where(
      and(
        inArray(offers.canonicalVariantId, variantIds),
        eq(offers.status, 'active'),
        isNotNull(offers.priceAmount),
      ),
    );
  const pricedOffers = priced?.count ?? 0;
  if (pricedOffers === 0) {
    return {
      reasonCode: 'promotion_awaiting_offer',
      detail: `product ${productId} has no active priced offer yet`,
    };
  }

  // Rule 5.
  if (await seededOnlyFromScrapedStorefronts(variantIds)) {
    await context.writer.promoteProduct({ productId, actorOxyUserId: context.actorOxyUserId });
    return {
      reasonCode: 'reference_product_promoted',
      detail: `product ${productId} promoted with ${String(pricedOffers)} priced offer(s) and no image (scraped storefront)`,
      canonicalProductId: productId,
    };
  }
  const [imaged] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(canonicalImages)
    .where(
      and(
        eq(canonicalImages.productId, productId),
        eq(canonicalImages.status, 'active'),
        isNotNull(canonicalImages.fileId),
      ),
    );
  if ((imaged?.count ?? 0) === 0) {
    return {
      reasonCode: 'promotion_awaiting_image',
      detail: `product ${productId} shows no image yet`,
    };
  }

  await context.writer.promoteProduct({ productId, actorOxyUserId: context.actorOxyUserId });
  return {
    reasonCode: 'reference_product_promoted',
    detail: `product ${productId} promoted with ${String(pricedOffers)} priced offer(s)`,
    canonicalProductId: productId,
  };
}

/**
 * Whether EVERY active source link of these variants comes from a scraped
 * storefront — and there is at least one.
 *
 * "Every", not "any": a product a scraped store seeded that a licensed feed
 * later joined DOES have a source that can supply a photograph, so it keeps
 * waiting for one like any other. Only a product whose every source is a scraped
 * storefront is exempt from rule 5.
 */
async function seededOnlyFromScrapedStorefronts(variantIds: readonly string[]): Promise<boolean> {
  const [row] = await getDb()
    .select({
      total: sql<number>`count(*)::int`,
      scraped: sql<number>`count(*) filter (where ${inArray(catalogSourceConfigs.provider, [...SCRAPED_STOREFRONT_PROVIDERS])})::int`,
    })
    .from(canonicalVariantSourceLinks)
    .innerJoin(sourceRecords, eq(sourceRecords.id, canonicalVariantSourceLinks.sourceRecordId))
    .leftJoin(catalogSourceConfigs, eq(catalogSourceConfigs.sourceId, sourceRecords.sourceId))
    .where(
      and(
        inArray(canonicalVariantSourceLinks.variantId, [...variantIds]),
        eq(canonicalVariantSourceLinks.status, 'active'),
      ),
    );
  return (row?.total ?? 0) > 0 && row?.scraped === row?.total;
}
