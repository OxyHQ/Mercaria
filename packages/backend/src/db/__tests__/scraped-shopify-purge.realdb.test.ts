/**
 * Migrations 0196 and 0198 — the purge of scraped Shopify storefront content — against a
 * REAL PostgreSQL server.
 *
 * The legal ruling keeps a crawled store's name, price, availability and link
 * back, and nothing of its photographs or written descriptions. 0196 removes what
 * was stored before the code stopped storing it. A mock cannot prove it: the
 * statements lean on a CHECK-laden schema, a file-reference trigger on
 * `canonical_images`, an append-only trigger on the localization history that the
 * migration must lift for exactly the rows it purges, and on `JOIN`s through
 * four tables that only a server resolves.
 *
 * ## The whole proof runs inside ONE transaction that is rolled back
 *
 * Fixtures, the migration's own SQL (read from the file and executed statement
 * by statement, so this tests what ships and not a copy) and the assertions all
 * share one transaction, and it never commits. That is not tidiness: the
 * localization history is append-only by trigger, so committed fixtures could
 * not be cleaned up, and the migration is provider-scoped but GLOBAL — run
 * against the shared test database for real it would touch any sibling file's
 * Shopify rows. Uncommitted, nothing here is ever visible to anyone else.
 *
 * ## What each case is for
 *
 *  - a product `reference_products` MINTED from a Shopify object, found through
 *    the backfill record (the production path: the description is copied once,
 *    at mint);
 *  - a product whose description is exactly a linked Shopify record's stored
 *    description, with no backfill record (the second recognition rule);
 *  - a SELLER's product linked to a Shopify record whose own description is
 *    different — it must keep the words the seller wrote;
 *  - an AUTHORIZED source (`shopify`, the connector's provider id, and a feed
 *    import): every photograph, description and payload of it must survive —
 *    the migration names a provider EXACTLY and reaches nothing else.
 *
 * The control runs BEFORE the migration where it can: a purge that "passes"
 * because the fixture never held the content would look identical to one that
 * works.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import { closePostgres, connectPostgres, type Database } from '../postgres.js';
import { catalogBackfillRecords, catalogBackfillRuns } from '../schema/backfill.js';
import {
  canonicalImages,
  canonicalProducts,
  canonicalProductSourceLinks,
} from '../schema/canonicalCatalog.js';
import { canonicalSourceMediaImports } from '../schema/canonicalSourceMedia.js';
import { canonicalProductLocalizations } from '../schema/catalogLocalization.js';
import { catalogSourceConfigs, catalogSourceObjects } from '../schema/ingestion.js';
import { catalogSources, sourceRecords } from '../schema/provenance.js';
import { SCRAPED_STOREFRONT_PROVIDERS } from '../../services/open-data/scraped-content.js';
import { sweepScrapedPayloads } from '../../services/ingestion/scraped-payload-sweep.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const DRIZZLE = join(HERE, '..', '..', '..', 'drizzle');
/** The purge (descriptions, localizations, images) and the payload strip, in the order they run. */
const PURGE = join(DRIZZLE, '0196_purge_scraped_shopify_content.sql');
const STRIP = join(DRIZZLE, '0198_strip_scraped_shopify_payload.sql');
const MIGRATIONS = [PURGE, STRIP] as const;

const RUN = uuidv7().replace(/-/gu, '').slice(-10);
const SCRAPED_TEXT = 'Fabricados a mano en Portugal con suave piel de napa vacuna';
const SELLER_TEXT = 'My own words, written by the seller who lists this';
const CONNECTOR_TEXT = 'Written by the merchant who connected their store';

/** A sentinel thrown to roll the transaction back after the assertions. */
class RollBack extends Error {}

let db: Database;

/** The migration's statements, as the migrator runs them: split on its breakpoint. */
function migrationStatements(file: string): string[] {
  return readFileSync(file, 'utf8')
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement !== '');
}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

async function runMigration(tx: Tx): Promise<void> {
  for (const file of MIGRATIONS) {
    for (const statement of migrationStatements(file)) {
      await tx.execute(sql.raw(statement));
    }
  }
}

function digest(): string {
  return uuidv7().replace(/-/gu, '').padEnd(64, '0').slice(0, 64);
}

async function insertSource(
  tx: Tx,
  label: string,
  provider: string,
): Promise<{ sourceId: string }> {
  const [source] = await tx
    .insert(catalogSources)
    .values({
      kind: 'feed',
      name: `purge-${label}-${RUN}`,
      mayDisplay: true,
      mayStore: true,
      attributionRequired: false,
    })
    .returning({ id: catalogSources.id });
  if (source === undefined) throw new Error('source insert returned no row');
  await tx.insert(catalogSourceConfigs).values({
    sourceId: source.id,
    provider,
    sourceAccountRef: `${label}-${RUN}.example.test`,
    fetchCadenceSeconds: 3_600,
    freshnessTtlSeconds: 3_600,
    pageSize: 50,
  });
  return { sourceId: source.id };
}

async function insertRecord(
  tx: Tx,
  sourceId: string,
  label: string,
  payload: Record<string, unknown>,
): Promise<string> {
  const [record] = await tx
    .insert(sourceRecords)
    .values({
      sourceId,
      externalType: 'offer',
      externalId: `${label}-${RUN}`,
      observedAt: new Date(),
      contentHash: digest(),
      payload,
    })
    .returning({ id: sourceRecords.id });
  if (record === undefined) throw new Error('source record insert returned no row');
  return record.id;
}

async function insertProduct(tx: Tx, label: string, description: string): Promise<string> {
  const name = `Purge ${label} ${RUN}`;
  const [product] = await tx
    .insert(canonicalProducts)
    .values({
      name,
      normalizedName: name.toLowerCase(),
      slug: `purge-${label}-${RUN}`,
      searchTokens: [],
      status: 'active',
      description,
    })
    .returning({ id: canonicalProducts.id });
  if (product === undefined) throw new Error('product insert returned no row');
  return product.id;
}

async function linkProduct(tx: Tx, productId: string, sourceRecordId: string): Promise<void> {
  await tx.insert(canonicalProductSourceLinks).values({
    productId,
    sourceRecordId,
    method: 'connector_declared',
    matchRule: 'purge-test',
    status: 'active',
  });
}

async function giveImage(tx: Tx, productId: string, sourceRecordId: string): Promise<string> {
  const [image] = await tx
    .insert(canonicalImages)
    .values({
      productId,
      fileId: uuidv7(),
      sourceRecordId,
      kind: 'image',
      status: 'active',
      position: 0,
    })
    .returning({ id: canonicalImages.id });
  if (image === undefined) throw new Error('image insert returned no row');
  return image.id;
}

async function localize(tx: Tx, productId: string, description: string): Promise<void> {
  await tx.insert(canonicalProductLocalizations).values({
    canonicalProductId: productId,
    locale: 'fr',
    status: 'machine_translated',
    provenance: 'machine',
    name: `Nom ${RUN}`,
    description,
  });
}

async function descriptionOf(tx: Tx, productId: string): Promise<string | null> {
  const [row] = await tx
    .select({ description: canonicalProducts.description })
    .from(canonicalProducts)
    .where(eq(canonicalProducts.id, productId));
  return row?.description ?? null;
}

async function imagesOf(tx: Tx, productId: string): Promise<number> {
  const rows = await tx
    .select({ id: canonicalImages.id })
    .from(canonicalImages)
    .where(eq(canonicalImages.productId, productId));
  return rows.length;
}

async function importsOf(tx: Tx, productId: string): Promise<number> {
  const rows = await tx
    .select({ id: canonicalSourceMediaImports.id })
    .from(canonicalSourceMediaImports)
    .where(eq(canonicalSourceMediaImports.canonicalProductId, productId));
  return rows.length;
}

async function payloadOf(tx: Tx, recordId: string): Promise<Record<string, unknown>> {
  const [row] = await tx
    .select({ payload: sourceRecords.payload })
    .from(sourceRecords)
    .where(eq(sourceRecords.id, recordId));
  return (row?.payload ?? {}) as Record<string, unknown>;
}

beforeAll(async () => {
  db = await connectPostgres();
}, 120_000);

afterAll(async () => {
  await closePostgres();
}, 120_000);

describe('migration 0196 purges scraped Shopify storefront content and nothing else', () => {
  it('names the provider the code names, and no other', () => {
    for (const file of MIGRATIONS) {
      const text = readFileSync(file, 'utf8');
      const named = new Set(
        [...text.matchAll(/c\."provider" = '([a-z_]+)'/gu)].map((match) => match[1]),
      );
      expect([...named], file).toEqual([...SCRAPED_STOREFRONT_PROVIDERS]);
      expect(text, file).toMatch(/^-- oxy:deploy-phase=(pre|post)$/mu);
    }
  });

  it('is `pre` on both files, so neither can block a later `pre` migration', () => {
    // The ledger is a high-water mark: a `post` migration that is still UNAPPLIED
    // when a later `pre` one is queued makes the migrator refuse the whole deploy
    // ("pre-deploy migration queued behind the post-deploy migration"). That is
    // how 0196 failed behind 0197 and how 0198 would have failed behind 0199. Both
    // files wait for nothing — the image that stops storing the content is live —
    // so both are `pre`, applied in journal order.
    const phase = (file: string) =>
      /^-- oxy:deploy-phase=(pre|post)$/mu.exec(readFileSync(file, 'utf8'))?.[1];
    expect(phase(PURGE)).toBe('pre');
    expect(phase(STRIP)).toBe('pre');
    const journal = JSON.parse(readFileSync(join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as {
      entries: { tag: string; when: number }[];
    };
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags.indexOf('0196_purge_scraped_shopify_content')).toBeLessThan(
      tags.indexOf('0198_strip_scraped_shopify_payload'),
    );
  });

  it('declares the statement budget a large data purge needs, within what the migrator allows', () => {
    // The migrator's default is 120 s. The first deploy of this purge was
    // cancelled by it; both files now declare their own, each at most 3600 s. The payload strip's is the SMALLEST that fits a bounded statement (the bulk history is the sweep's, not a migration's)
    // (`MAX_STATEMENT_TIMEOUT_SECONDS`), and exactly one marker per file.
    for (const file of MIGRATIONS) {
      const markers = [
        ...readFileSync(file, 'utf8').matchAll(/^-- oxy:statement-timeout=(\d+)s$/gmu),
      ];
      expect(markers, file).toHaveLength(1);
      const seconds = Number(markers[0]?.[1]);
      expect(seconds, file).toBeGreaterThan(120);
      expect(seconds, file).toBeLessThanOrEqual(3600);
      // A deploy waits 10 minutes for its migrate step: no migration may declare
      // a budget it could not finish inside.
      // (0196 is the exception that proves it: it ran in production in seconds,
      // well inside its 900 s; the one that did not fit was the all-rows strip.)
      if (file === STRIP) expect(seconds, file).toBeLessThanOrEqual(600);
    }
  });

  it('never repeats the scraped-product set as a subquery that reads the OUTER row', () => {
    // The regression this file exists for: `btrim(...) = p."description"` inside
    // the `IN (...)` made the subquery correlated, so Postgres re-ran the whole
    // union once per product and the statement outran its timeout in production.
    // The set is built once into a temp table and every statement reads that.
    // Code only: the file's own comments quote the offending text.
    const text = readFileSync(PURGE, 'utf8')
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n');
    expect(text).not.toMatch(/=\s*p\."description"/u);
    expect(text).toContain('CREATE TEMP TABLE "scraped_shopify_products"');
    const reads = text.match(/FROM "scraped_shopify_products"/gu) ?? [];
    expect(reads.length).toBeGreaterThanOrEqual(4);
    // The set's definition appears exactly ONCE.
    expect((text.match(/source_object:/gu) ?? []).length).toBe(1);
  });

  it('removes descriptions, photographs, queued copies and payload content — and keeps the four facts', async () => {
    let observed: Record<string, unknown> | undefined;
    try {
      await db.transaction(async (tx) => {
        const scraped = await insertSource(tx, 'scraped', 'shopify_storefront');
        const authorized = await insertSource(tx, 'authorized', 'shopify');

        // ── Case 1: minted from a Shopify object (the production path) ──────
        const mintedRecord = await insertRecord(tx, scraped.sourceId, 'minted', {
          title: 'VEGA FLORENTIK BORDEAUX',
          description: SCRAPED_TEXT,
          media: ['https://cdn.shopify.com/s/files/1/a.jpg'],
          price: 17_900,
          currency: 'EUR',
          availability: 'in_stock',
          url: 'https://pompeiibrand.com/products/vega?variant=1',
          facts: [{ key: 'shopify.vendor', value: 'Pompeii' }],
        });
        const minted = await insertProduct(tx, 'minted', SCRAPED_TEXT);
        await linkProduct(tx, minted, mintedRecord);
        await giveImage(tx, minted, mintedRecord);
        // The link's own trigger queued the copy of the record's media (0173).
        await localize(tx, minted, `${SCRAPED_TEXT} (fr)`);
        // The record the backfill minted this product from: source object, run,
        // and the `reference_product_minted` record naming it.
        const seenAt = new Date();
        const [object] = await tx
          .insert(catalogSourceObjects)
          .values({
            sourceId: scraped.sourceId,
            externalType: 'offer',
            externalId: `minted-${RUN}`,
            currentSourceRecordId: mintedRecord,
            // ONE instant for all three: `catalog_source_objects_seen_order_check`
            // orders first <= current <= last seen, and three `new Date()` calls
            // land on different milliseconds.
            currentObservedAt: seenAt,
            currentContentHash: digest(),
            firstObservedAt: seenAt,
            lastSeenAt: seenAt,
            staleAt: new Date(Date.now() + 3_600_000),
          })
          .returning({ id: catalogSourceObjects.id });
        if (object === undefined) throw new Error('source object insert returned no row');
        const [backfillRun] = await tx
          .insert(catalogBackfillRuns)
          .values({
            stage: 'reference_products',
            mode: 'apply',
            mappingVersion: 1,
            cohortKind: 'all',
            status: 'pending',
            requestedByOxyUserId: `purge-test-${RUN}`,
          })
          .returning({ id: catalogBackfillRuns.id });
        if (backfillRun === undefined) throw new Error('backfill run insert returned no row');
        await tx.insert(catalogBackfillRecords).values({
          runId: backfillRun.id,
          stage: 'reference_products',
          mode: 'apply',
          mappingVersion: 1,
          subjectKind: 'source_object',
          subjectKey: `source_object:${object.id}`,
          outcome: 'created',
          reasonCode: 'reference_product_minted',
          canonicalProductId: minted,
        });

        // ── Case 2: no backfill record; the description IS a linked record's ─
        const equalRecord = await insertRecord(tx, scraped.sourceId, 'equal', {
          title: 'Second product',
          description: `  ${SCRAPED_TEXT} 2  `,
          media: ['https://cdn.shopify.com/s/files/1/b.jpg'],
          price: 9_900,
        });
        const equal = await insertProduct(tx, 'equal', `${SCRAPED_TEXT} 2`);
        await linkProduct(tx, equal, equalRecord);
        await giveImage(tx, equal, equalRecord);

        // ── Case 3: a SELLER's words on a product a Shopify record also links ─
        const sellerRecord = await insertRecord(tx, scraped.sourceId, 'seller', {
          title: 'Third product',
          description: SCRAPED_TEXT,
          media: ['https://cdn.shopify.com/s/files/1/c.jpg'],
        });
        const seller = await insertProduct(tx, 'seller', SELLER_TEXT);
        await linkProduct(tx, seller, sellerRecord);

        // ── Case 4: an AUTHORIZED source — nothing of it may change ─────────
        const connectorRecord = await insertRecord(tx, authorized.sourceId, 'connector', {
          title: 'Connector product',
          description: CONNECTOR_TEXT,
          media: ['https://cdn.example.test/authorized.jpg'],
          price: 5_000,
        });
        const connector = await insertProduct(tx, 'connector', CONNECTOR_TEXT);
        await linkProduct(tx, connector, connectorRecord);
        await giveImage(tx, connector, connectorRecord);

        // ── The controls: every case really holds the content before ────────
        expect(await descriptionOf(tx, minted)).toBe(SCRAPED_TEXT);
        expect(await imagesOf(tx, minted)).toBe(1);
        expect(await importsOf(tx, minted)).toBe(1);
        expect((await payloadOf(tx, mintedRecord)).media).toBeDefined();
        expect(await imagesOf(tx, equal)).toBe(1);
        const before = await tx.execute(sql`
          select count(*)::int as n from catalog_localization_revisions
           where entity_id = ${minted} and field_key = 'canonical_product.description'
             and value like ${`${SCRAPED_TEXT}%`}`);
        expect((before as unknown as { n: number }[])[0]?.n).toBe(1);

        await runMigration(tx);

        // ── Case 1 ──────────────────────────────────────────────────────────
        expect(await descriptionOf(tx, minted)).toBeNull();
        expect(await imagesOf(tx, minted)).toBe(0);
        expect(await importsOf(tx, minted)).toBe(0);
        const mintedPayload = await payloadOf(tx, mintedRecord);
        expect(mintedPayload.media).toBeUndefined();
        expect(mintedPayload.description).toBeUndefined();
        // The four kept facts, and the structure around them, are untouched.
        expect(mintedPayload).toMatchObject({
          title: 'VEGA FLORENTIK BORDEAUX',
          price: 17_900,
          currency: 'EUR',
          availability: 'in_stock',
          url: 'https://pompeiibrand.com/products/vega?variant=1',
        });
        expect(mintedPayload.facts).toEqual([{ key: 'shopify.vendor', value: 'Pompeii' }]);
        const [localized] = await tx
          .select({
            name: canonicalProductLocalizations.name,
            description: canonicalProductLocalizations.description,
          })
          .from(canonicalProductLocalizations)
          .where(eq(canonicalProductLocalizations.canonicalProductId, minted));
        expect(localized?.name).toBe(`Nom ${RUN}`);
        expect(localized?.description).toBeNull();
        // The append-only history of that description went with it: no revision
        // still carries the scraped words. (The product update that follows marks
        // the localization `stale`, which writes one fresh revision whose value is
        // the now-NULL description — content-free.)
        const history = await tx.execute(sql`
          select count(*)::int as n from catalog_localization_revisions
           where entity_kind = 'canonical_product'
             and field_key = 'canonical_product.description'
             and entity_id = ${minted}
             and value is not null`);
        expect((history as unknown as { n: number }[])[0]?.n).toBe(0);
        const guard = await tx.execute(sql`
          select tgenabled from pg_trigger
           where tgname = 'catalog_localization_revisions_append_only'`);
        expect((guard as unknown as { tgenabled: string }[])[0]?.tgenabled).toBe('O');

        // ── Case 2 ──────────────────────────────────────────────────────────
        expect(await descriptionOf(tx, equal)).toBeNull();
        expect(await imagesOf(tx, equal)).toBe(0);

        // ── Case 3: the seller's words survive; the scraped record is stripped
        expect(await descriptionOf(tx, seller)).toBe(SELLER_TEXT);
        // The migration is BOUNDED to the observations the catalogue still reads
        // (each object's current one), so the history is still here — and the
        // background sweep, run in committed batches of TWO to exercise the
        // keyset, takes it.
        expect((await payloadOf(tx, sellerRecord)).description).toBe(SCRAPED_TEXT);
        expect((await payloadOf(tx, equalRecord)).media).toBeDefined();
        const swept = await sweepScrapedPayloads(tx, { batchSize: 2, pauseMs: 0 });
        expect(swept.stripped).toBeGreaterThanOrEqual(2);
        expect(swept.batches).toBeGreaterThanOrEqual(1);
        const sellerPayload = await payloadOf(tx, sellerRecord);
        expect(await payloadOf(tx, equalRecord)).not.toHaveProperty('media');
        expect(sellerPayload.description).toBeUndefined();
        expect(sellerPayload.media).toBeUndefined();
        expect(sellerPayload.title).toBe('Third product');

        // ── Case 4: the authorized source is untouched, in every respect ─────
        expect(await descriptionOf(tx, connector)).toBe(CONNECTOR_TEXT);
        expect(await imagesOf(tx, connector)).toBe(1);
        expect(await importsOf(tx, connector)).toBe(1);
        expect(await payloadOf(tx, connectorRecord)).toEqual({
          title: 'Connector product',
          description: CONNECTOR_TEXT,
          media: ['https://cdn.example.test/authorized.jpg'],
          price: 5_000,
        });

        // ── Idempotent: a second run changes nothing and does not fail ───────
        await runMigration(tx);
        expect((await sweepScrapedPayloads(tx, { batchSize: 2, pauseMs: 0 })).stripped).toBe(0);
        expect(await descriptionOf(tx, minted)).toBeNull();
        expect(await descriptionOf(tx, seller)).toBe(SELLER_TEXT);
        expect(await imagesOf(tx, connector)).toBe(1);

        observed = { ok: true };
        throw new RollBack();
      });
    } catch (error) {
      if (!(error instanceof RollBack)) throw error;
    }
    expect(observed).toEqual({ ok: true });

    // Nothing leaked out of the rolled-back transaction.
    const leaked = await db
      .select({ id: canonicalProducts.id })
      .from(canonicalProducts)
      .where(inArray(canonicalProducts.slug, [`purge-minted-${RUN}`, `purge-seller-${RUN}`]));
    expect(leaked).toEqual([]);
  }, 60_000);
});
