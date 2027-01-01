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

/** Products with at least two recorded observations in the window, newest activity first. */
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
    select p.slug as slug, p.name as name, count(*)::int as observations,
           min(s.observed_at) as first_at, max(s.observed_at) as last_at
    from offer_price_snapshots s
    join offers o on o.id = s.offer_id
    join canonical_variants v on v.id = o.canonical_variant_id
    join canonical_products p on p.id = v.product_id
    where s.observed_at >= ${input.since}
      and cardinality(s.anomalies) = 0
      and p.status = 'active' and p.is_demo = false
      and o.status = 'active'
    group by p.id, p.slug, p.name
    having count(*) >= 2
    order by max(s.observed_at) desc, p.id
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

/** The biggest real drops in the window, by percentage. */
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
    with observed as (
      select s.offer_id, s.id, s.item_price_amount as amount, s.item_price_currency as currency,
             s.observed_at, s.availability,
             row_number() over (partition by s.offer_id order by s.observed_at asc, s.id asc) as rn_first,
             row_number() over (partition by s.offer_id order by s.observed_at desc, s.id desc) as rn_last
      from offer_price_snapshots s
      where s.observed_at >= ${input.since} and cardinality(s.anomalies) = 0
    )
    select p.slug as slug, p.name as name, f.currency as currency,
           f.amount as from_amount, l.amount as to_amount,
           f.observed_at as first_at, l.observed_at as last_at
    from observed f
    join observed l on l.offer_id = f.offer_id and l.rn_last = 1 and f.rn_first = 1
    join offers o on o.id = f.offer_id
    join canonical_variants v on v.id = o.canonical_variant_id
    join canonical_products p on p.id = v.product_id
    where l.currency = f.currency
      and l.amount < f.amount
      and l.availability = 'in_stock'
      and o.status = 'active'
      and p.status = 'active' and p.is_demo = false
    order by (f.amount - l.amount)::float8 / f.amount desc, p.id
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
