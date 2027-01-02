import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { closePostgres, connectPostgres } from '../postgres.js';
import { withStatementTimeout } from '../seo/statementTimeout.js';

beforeAll(async () => {
  await connectPostgres();
});
afterAll(async () => {
  await closePostgres();
});

describe('withStatementTimeout', () => {
  it('cancels a read that runs past the budget instead of holding its connection', async () => {
    const started = Date.now();
    await expect(
      withStatementTimeout(200, (db) => db.execute(sql`select pg_sleep(5)`)),
    ).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('lets a read inside the budget finish and return its rows', async () => {
    const rows = await withStatementTimeout(5_000, (db) => db.execute(sql`select 1 as one`));
    expect(Array.from(rows as unknown as { one: number }[])[0]?.one).toBe(1);
  });

  it('does not leak the timeout onto the pooled connection the next caller borrows', async () => {
    await withStatementTimeout(200, (db) => db.execute(sql`select 1`));
    // SET LOCAL ended with the transaction, so a later statement is unbounded here.
    const { getDb } = await import('../postgres.js');
    await expect(getDb().execute(sql`select pg_sleep(0.5)`)).resolves.toBeDefined();
  });
});
