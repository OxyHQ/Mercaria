/**
 * The reads behind `/price-tracker` (SEO M3): which products have recorded price
 * history, and which real price drops were observed.
 *
 * READ ONLY, over `offer_price_snapshots` — the immutable observation store —
 * and nothing else written or derived. The two rules that keep the page honest
 * are in the SQL, not in a comment:
 *
 *  - **A drop is one offer against itself.** The earliest and the latest
 *    observation of the SAME offer in the window, in the SAME currency, neither
 *    flagged anomalous, with the later one lower and the offer still in stock.
 *    A cheaper seller appearing is not a price drop, a currency change is not
 *    one either, and a `compare_at` "was" price is never read at all.
 *  - **Only real, public inventory.** Active products that are not demo, and
 *    offers that are still active, so a retired offer's old low is not a
 *    headline.
 *
 * Raw SQL with literal table names: these are a two-CTE window query no query
 * builder expresses legibly, and every table and column is written out in full
 * so no drizzle column is interpolated into a correlated position.
 */

import { sql } from 'drizzle-orm';
import type { CurrencyCode, PriceTrackerDrop, PriceTrackerProduct } from '@mercaria/shared-types';
import type { DatabaseOrTransaction } from '../postgres.js';

function isoDay(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString().slice(0, 10);
}

/**
 * Products with at least two recorded observations in the window, newest
 * activity first.
 *
 * Driven from the ACTIVE offers (the partial indexes on `offers` cover exactly
 * that predicate) and probing each offer's snapshots through the
 * `(offer_id, observed_at)` index. The first version grouped every snapshot in
 * the window — a sequential scan of the largest table in the system, on every
 * render of the page and every sitemap fetch, with nothing to bound it.
 */
export async function listTrackedProducts(
  db: DatabaseOrTransaction,
  input: { readonly since: Date; readonly limit: number },
): Promise<PriceTrackerProduct[]> {
  const rows = await db.execute<{
    slug: string;
    name: string;
    observations: number;
    first_at: Date | string;
    last_at: Date | string;
  }>(sql`
    select p.slug as slug, p.name as name, sum(w.observations)::int as observations,
           min(w.first_at) as first_at, max(w.last_at) as last_at
    from offers o
    join canonical_variants v on v.id = o.canonical_variant_id
    join canonical_products p on p.id = v.product_id
    cross join lateral (
      select count(*) as observations, min(s.observed_at) as first_at, max(s.observed_at) as last_at
      from offer_price_snapshots s
      where s.offer_id = o.id and s.observed_at >= ${input.since} and cardinality(s.anomalies) = 0
    ) w
    where o.status = 'active' and p.status = 'active' and p.is_demo = false and w.observations > 0
    group by p.id, p.slug, p.name
    having sum(w.observations) >= 2
    order by max(w.last_at) desc, p.id
    limit ${input.limit}
  `);
  return [...rows].map((row) => ({
    slug: row.slug,
    name: row.name,
    observations: Number(row.observations),
    since: isoDay(row.first_at),
    latest: isoDay(row.last_at),
  }));
}

/**
 * The biggest real drops in the window, by percentage — one per product.
 *
 * For each ACTIVE offer the earliest and the latest observation in the window are
 * two `LIMIT 1` probes of the `(offer_id, observed_at)` index — a lateral join —
 * rather than a window function over every snapshot in the window.
 */
export async function listPriceDrops(
  db: DatabaseOrTransaction,
  input: { readonly since: Date; readonly limit: number },
): Promise<PriceTrackerDrop[]> {
  const rows = await db.execute<{
    slug: string;
    name: string;
    currency: string;
    from_amount: string | number;
    to_amount: string | number;
    first_at: Date | string;
    last_at: Date | string;
  }>(sql`
    select drops.slug, drops.name, drops.currency, drops.from_amount, drops.to_amount,
           drops.first_at, drops.last_at
    from (
      -- ONE row per product: the deepest drop among its offers. A product sold by
      -- several sellers would otherwise list the same page once per offer.
      select distinct on (p.id)
             p.id as product_id, p.slug as slug, p.name as name, f.currency as currency,
             f.amount as from_amount, l.amount as to_amount,
             f.observed_at as first_at, l.observed_at as last_at
      from offers o
      join canonical_variants v on v.id = o.canonical_variant_id
      join canonical_products p on p.id = v.product_id
      cross join lateral (
        select s.item_price_amount as amount, s.item_price_currency as currency, s.observed_at
        from offer_price_snapshots s
        where s.offer_id = o.id and s.observed_at >= ${input.since} and cardinality(s.anomalies) = 0
        order by s.observed_at asc, s.id asc
        limit 1
      ) f
      cross join lateral (
        select s.item_price_amount as amount, s.item_price_currency as currency,
               s.observed_at, s.availability
        from offer_price_snapshots s
        where s.offer_id = o.id and s.observed_at >= ${input.since} and cardinality(s.anomalies) = 0
        order by s.observed_at desc, s.id desc
        limit 1
      ) l
      where o.status = 'active' and p.status = 'active' and p.is_demo = false
        and l.currency = f.currency
        and l.amount < f.amount
        and l.availability = 'in_stock'
      order by p.id, (f.amount - l.amount)::float8 / f.amount desc, o.id
    ) drops
    order by (drops.from_amount - drops.to_amount)::float8 / drops.from_amount desc, drops.product_id
    limit ${input.limit}
  `);
  return [...rows].map((row) => {
    const from = Number(row.from_amount);
    const to = Number(row.to_amount);
    return {
      slug: row.slug,
      name: row.name,
      currency: row.currency as CurrencyCode,
      fromAmount: from,
      toAmount: to,
      percent: Math.round(((from - to) / from) * 1000) / 10,
      since: isoDay(row.first_at),
      until: isoDay(row.last_at),
    };
  });
}
