/**
 * The bulk half of the scraped-storefront purge: strip `media` and `description`
 * out of every stored observation a scraped storefront ever wrote.
 *
 * ## Why this is a sweep and not a migration
 *
 * It began as migration 0198, one `UPDATE` over every `source_records` row of
 * every `shopify_storefront` source. In production that statement was still
 * running when the deploy's migrate step gave up waiting (10 minutes): each
 * re-observed variant of every store is a row, each row's payload is a jsonb
 * holding the store's whole description, and the statement rewrites all of them
 * in ONE transaction. A migration has to finish inside the deploy, and this does
 * not. So the migration now strips only the rows the catalogue still reads
 * (the current observation of each object), and this sweep strips the history,
 * in small committed batches, in the background, on every task.
 *
 * ## Safe to run anywhere, any number of times
 *
 * - **Exact scope.** Rows are selected by `catalog_source_configs.provider` in
 *   {@link SCRAPED_STOREFRONT_PROVIDERS}; the authorized Shopify connector is a
 *   different provider and is never matched.
 * - **Keyset, one pass.** Batches walk `source_records.id` upward, so a run is
 *   one pass over the table and never re-reads a batch it has finished.
 * - **`FOR UPDATE SKIP LOCKED`.** Two tasks sweeping at once take different
 *   batches instead of queueing on each other's rows, and a row another writer
 *   holds is skipped, not waited for (the next run gets it).
 * - **Idempotent.** A row without the keys is left untouched, so a second pass
 *   writes nothing.
 * - **Bounded in time.** Observations written after the ingestion boundary
 *   began stripping carry neither key, so the sweep only has work to do for a
 *   while; it stops starting after {@link SWEEP_END}.
 *
 * Nothing here is gated by an environment variable: it is the legal ruling, it
 * does no work once the data is clean, and a flag would be a way to leave the
 * store's text in the database.
 */

import { sql } from 'drizzle-orm';
import { getDb, type DatabaseOrTransaction } from '../../db/postgres.js';
import { log } from '../../lib/logger.js';
import { SCRAPED_STOREFRONT_PROVIDERS } from '../open-data/scraped-content.js';

/** Rows examined (and locked) per batch. Small enough that a batch commits in well under a second. */
export const SWEEP_BATCH_SIZE = 500;

/** The pause between batches, so the sweep never competes with live traffic. */
export const SWEEP_PAUSE_MS = 150;

/** After this instant the sweep no longer starts: by then every stored row has been swept. */
export const SWEEP_END = new Date('2027-03-01T00:00:00.000Z');

/** What one batch did. `lastId` is `null` exactly when it found no row past the cursor. */
export interface SweepBatchResult {
  readonly lastId: string | null;
  readonly scanned: number;
  readonly stripped: number;
}

/** What a whole pass did. */
export interface SweepResult {
  readonly batches: number;
  readonly scanned: number;
  readonly stripped: number;
}

/** Strip one batch of scraped-storefront observations past `after`. */
export async function sweepScrapedPayloadBatch(
  db: DatabaseOrTransaction,
  input: { readonly after: string; readonly limit: number },
): Promise<SweepBatchResult> {
  const providers = sql.join(
    SCRAPED_STOREFRONT_PROVIDERS.map((provider) => sql`${provider}`),
    sql`, `,
  );
  const rows = (await db.execute(sql`
    WITH batch AS (
      SELECT sr."id"
        FROM "source_records" sr
       WHERE sr."id" > ${input.after}
         AND sr."source_id" IN (
           SELECT c."source_id" FROM "catalog_source_configs" c
            WHERE c."provider" IN (${providers})
         )
       ORDER BY sr."id"
       LIMIT ${input.limit}
         FOR UPDATE OF sr SKIP LOCKED
    ),
    stripped AS (
      UPDATE "source_records" s
         SET "payload" = s."payload" - 'media' - 'description'
        FROM batch
       WHERE s."id" = batch."id"
         AND s."payload" IS NOT NULL
         AND ((s."payload" -> 'media') IS NOT NULL OR (s."payload" -> 'description') IS NOT NULL)
      RETURNING s."id"
    )
    SELECT (SELECT max("id") FROM batch) AS "lastId",
           (SELECT count(*)::int FROM batch) AS "scanned",
           (SELECT count(*)::int FROM stripped) AS "stripped"
  `)) as unknown as { lastId: string | null; scanned: number; stripped: number }[];
  const row = rows[0];
  return {
    lastId: row?.lastId ?? null,
    scanned: row?.scanned ?? 0,
    stripped: row?.stripped ?? 0,
  };
}

/**
 * One full pass, batch by batch. Each batch is its own statement (its own
 * transaction when `db` is the pool), so progress is committed as it goes and a
 * failure loses at most one batch.
 */
export async function sweepScrapedPayloads(
  db: DatabaseOrTransaction,
  options: {
    readonly batchSize?: number;
    readonly pauseMs?: number;
    readonly shouldStop?: () => boolean;
  } = {},
): Promise<SweepResult> {
  const limit = options.batchSize ?? SWEEP_BATCH_SIZE;
  const pauseMs = options.pauseMs ?? SWEEP_PAUSE_MS;
  // The smallest text: every id sorts above the empty string.
  let after = '';
  let batches = 0;
  let scanned = 0;
  let stripped = 0;
  for (;;) {
    if (options.shouldStop?.() === true) break;
    const result = await sweepScrapedPayloadBatch(db, { after, limit });
    if (result.lastId === null) break;
    after = result.lastId;
    batches += 1;
    scanned += result.scanned;
    stripped += result.stripped;
    if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
  return { batches, scanned, stripped };
}

let started = false;
let stopping = false;

/** Wait before the first pass, so a task finishes booting (and the rollout settles) first. */
const START_DELAY_MS = 2 * 60_000;
/** After a failed pass, wait this long and try again, up to {@link MAX_ATTEMPTS} times. */
const RETRY_DELAY_MS = 5 * 60_000;
const MAX_ATTEMPTS = 6;

/**
 * Start the one-time background sweep on this task. Idempotent; every task may
 * run it (the batches are `SKIP LOCKED`); it ends after one clean pass.
 */
export function startScrapedPayloadSweep(now: Date = new Date()): void {
  if (started || now >= SWEEP_END) return;
  started = true;
  const run = async (attempt: number): Promise<void> => {
    if (stopping) return;
    try {
      const result = await sweepScrapedPayloads(getDb(), { shouldStop: () => stopping });
      log.general.info(result, '[ScrapedContent] stored scraped-storefront payloads swept');
    } catch (error) {
      log.general.error({ err: error, attempt }, '[ScrapedContent] payload sweep failed');
      if (attempt < MAX_ATTEMPTS && !stopping) {
        setTimeout(() => void run(attempt + 1), RETRY_DELAY_MS).unref?.();
      }
    }
  };
  setTimeout(() => void run(1), START_DELAY_MS).unref?.();
}

export function stopScrapedPayloadSweep(): void {
  stopping = true;
}
