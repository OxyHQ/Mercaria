/**
 * Bound one database read with `statement_timeout` (SEO sitemaps).
 *
 * A sitemap read that cannot finish must FAIL, not run for minutes: the runaway
 * page query (a correlated scan per product) held its connection while every
 * other request — sitemaps, product pages, checkout — queued for the pool. The
 * timeout is `SET LOCAL`, so it lives and dies with the transaction and never
 * leaks onto a pooled connection the next caller borrows.
 */

import { sql } from 'drizzle-orm';
import { getDb, type DatabaseOrTransaction } from '../postgres.js';

export async function withStatementTimeout<T>(
  milliseconds: number,
  run: (db: DatabaseOrTransaction) => Promise<T>,
): Promise<T> {
  const bounded = Math.max(1, Math.trunc(milliseconds));
  return getDb().transaction(async (tx) => {
    // A constant integer, never user input.
    await tx.execute(sql.raw(`set local statement_timeout = ${bounded}`));
    return run(tx);
  });
}
