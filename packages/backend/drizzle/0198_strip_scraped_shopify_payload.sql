-- oxy:deploy-phase=post
-- oxy:statement-timeout=1800s
-- oxy:rollback=accepted: source_records.payload loses its media and description keys for scraped Shopify storefront observations, on purpose (legal ruling) and NOT restorable, because restoring the store's photographs and description is what the ruling forbids. Nothing needs the pre-image: the payload keeps the title, price, availability and link back to the store, content_hash keeps hashing what was received, and the next ingestion pass writes a content-free observation
--
-- STRIP OF SCRAPED SHOPIFY STOREFRONT PAYLOAD CONTENT
--
-- The second half of the purge begun in 0196 (descriptions, localized copies,
-- queued and copied images). Every `source_records` row a `shopify_storefront`
-- source ever stored carries the store's image URLs (`media`) and its written
-- description (`description`) inside `payload`; this removes both keys and
-- nothing else. It is its OWN migration, with its OWN statement budget, for two
-- reasons: it is by far the largest write (it rewrites the jsonb of every such
-- observation), and 0196 already needs the payload's `description` to recognise
-- which products were seeded from scraped text, so it must run first.
--
-- One transaction per migration: if this cannot finish inside its budget it
-- rolls back whole, 0196 stays committed, and a re-run starts from a clean
-- state. `content_hash` keeps hashing what was RECEIVED, so the next pass writes
-- one fresh, content-free observation per variant and the objects read as
-- "updated" once — harmless.
--
-- Rows are identified by `catalog_source_configs.provider = 'shopify_storefront'`
-- only; the authorized Shopify connector (`shopify`) is untouched, and the
-- statement is a no-op on a database it has already stripped.
-- oxy:handwritten-begin=strip_scraped_shopify_payload
UPDATE "source_records" sr
   SET "payload" = sr."payload" - 'media' - 'description'
  FROM "catalog_source_configs" c
 WHERE c."source_id" = sr."source_id"
   AND c."provider" = 'shopify_storefront'
   AND sr."payload" IS NOT NULL
   AND ((sr."payload" -> 'media') IS NOT NULL OR (sr."payload" -> 'description') IS NOT NULL);
-- oxy:handwritten-end=strip_scraped_shopify_payload
