-- oxy:deploy-phase=pre
-- oxy:statement-timeout=300s
-- oxy:rollback=accepted: source_records.payload loses its media and description keys for the CURRENT observation of each scraped Shopify storefront object, on purpose (legal ruling) and NOT restorable, because restoring the store's photographs and description is what the ruling forbids. Nothing needs the pre-image: the payload keeps the title, price, availability and link back to the store, content_hash keeps hashing what was received, and the next ingestion pass writes a content-free observation. The older observations are stripped in committed batches by the background sweep (services/ingestion/scraped-payload-sweep.ts)
--
-- STRIP OF SCRAPED SHOPIFY STOREFRONT PAYLOAD CONTENT (the observations still in use)
--
-- The second half of the purge begun in 0196 (descriptions, localized copies,
-- queued and copied images). Every `source_records` row a `shopify_storefront`
-- source ever stored carries the store's image URLs (`media`) and its written
-- description (`description`) inside `payload`.
--
-- ONLY THE ROWS THE CATALOGUE STILL READS are stripped here: the current and the
-- last successful observation of each source object. That is a set bounded by the
-- number of scraped products and variants, so it finishes in seconds.
--
-- WHY NOT ALL OF THEM: this migration first stripped EVERY observation in one
-- statement, and in production (deploy 53139521177) it was still running when the
-- deploy's migrate step stopped waiting after 10 minutes. The history is one row
-- per re-observed variant per store, each holding the store's whole description,
-- and rewriting millions of jsonb values in a single transaction does not fit a
-- deploy. The rest is swept in small, committed batches in the background on
-- every task, and never again written (the ingestion boundary drops both keys):
-- `services/ingestion/scraped-payload-sweep.ts`.
--
-- WHY `pre`: the image that stops storing the content is ALREADY LIVE, so there is
-- nothing to wait for. It was `post`, and a `post` migration that is still
-- UNAPPLIED blocks every later `pre` migration in the queue (the migrator's
-- ledger is a high-water mark: "0199 is a pre-deploy migration queued behind the
-- post-deploy migration 0198") — the same failure 0196 hit behind 0197.
--
-- Rows are identified by `catalog_source_configs.provider = 'shopify_storefront'`
-- only; the authorized Shopify connector (`shopify`) is untouched, and the
-- statement is a no-op on a database it has already stripped.
-- oxy:handwritten-begin=strip_scraped_shopify_payload
UPDATE "source_records" sr
   SET "payload" = sr."payload" - 'media' - 'description'
  FROM (
    SELECT o."current_source_record_id" AS "id"
      FROM "catalog_source_objects" o
      JOIN "catalog_source_configs" c ON c."source_id" = o."source_id"
     WHERE c."provider" = 'shopify_storefront'
    UNION
    SELECT o."last_successful_source_record_id"
      FROM "catalog_source_objects" o
      JOIN "catalog_source_configs" c ON c."source_id" = o."source_id"
     WHERE c."provider" = 'shopify_storefront'
       AND o."last_successful_source_record_id" IS NOT NULL
  ) cur
 WHERE sr."id" = cur."id"
   AND sr."payload" IS NOT NULL
   AND ((sr."payload" -> 'media') IS NOT NULL OR (sr."payload" -> 'description') IS NOT NULL);
-- oxy:handwritten-end=strip_scraped_shopify_payload
