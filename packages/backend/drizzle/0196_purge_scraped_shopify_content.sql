-- oxy:deploy-phase=post
-- oxy:rollback=accepted: canonical_product_localizations.description, canonical_products.description and source_records.payload (its media and description keys) are cleared, and canonical_images, canonical_source_media_imports and catalog_localization_revisions rows for scraped Shopify storefront content are deleted, on purpose (legal ruling) and NOT restorable, because restoring them is what the ruling forbids. Nothing needs the pre-image: name, price, availability and the link back to the store are untouched, and the store's own authorized feed or connector supplies photographs and descriptions again once the store joins
--
-- PURGE OF SCRAPED SHOPIFY STOREFRONT CONTENT
--
-- The legal ruling on Shopify storefront crawling: Mercaria keeps ONLY a scraped
-- store's product name, price, availability and the link back to the store. Its
-- photographs and written descriptions are the store's own creative work and are
-- neither stored nor shown until the store joins or provides an authorized feed.
--
-- The provider (`shopify-storefront.ts`) and the ingestion boundary
-- (`ingest.service.ts`) no longer carry either. This migration removes what was
-- stored BEFORE they stopped. It is a `post` migration for exactly that reason:
-- it runs only once the new image is live, so no still-running previous task can
-- re-store the content after it is purged, and it is safe to re-run (every
-- statement is a no-op on a database it has already purged).
--
-- WHAT IT TARGETS, and what it cannot touch: rows are identified by
-- `catalog_source_configs.provider = 'shopify_storefront'` — the open-data
-- provider that reads the documents Clarity crawls — and by nothing else. The
-- AUTHORIZED Shopify connector (`connectors/shopify`, provider id `shopify`,
-- native listings) is a different string and a different path, and a merchant
-- connected it, so its photographs and descriptions are not here.
-- `scraped-content.test.ts` asserts this file names the same provider the code
-- does.
--
-- ORDER matters and is the reason this is one file:
--  1. localized copies of a description, and their append-only history,
--     BEFORE the product text they were translated from;
--  2. the product description;
--  3. the queue of image copies, then the images themselves (deleting a
--     `canonical_images` row releases its Oxy file through the reference trigger);
--  4. last, the stored payloads' `media` and `description`, because steps 1-2
--     still read them to recognise a description that was scraped.
--
-- WHICH PRODUCTS' descriptions are scraped: those `reference_products` minted from
-- a Shopify storefront object (the description was written once, at mint), plus
-- any product whose description is exactly a linked Shopify record's stored
-- description. A product a SELLER listed, whose description the seller wrote, is
-- in neither set.
--
-- oxy:handwritten-begin=purge_scraped_shopify_content
-- 1a. A localized description of a scraped product. Every such row keeps its
--     localized NAME and loses only the description. (The machine-write guard
--     cannot fire here: the row keeps its provenance, and a machine-provenance
--     row can never be `reviewed`/`approved` — `_machine_status_check`.)
UPDATE "canonical_product_localizations" l
   SET "description" = NULL, "updated_at" = date_trunc('milliseconds', now())
 WHERE l."description" IS NOT NULL
   AND l."canonical_product_id" IN (
     SELECT r."canonical_product_id"
       FROM "catalog_backfill_records" r
       JOIN "catalog_source_objects" o ON r."subject_key" = 'source_object:' || o."id"
       JOIN "catalog_source_configs" c ON c."source_id" = o."source_id"
      WHERE r."stage" = 'reference_products' AND r."mode" = 'apply'
        AND r."reason_code" = 'reference_product_minted'
        AND r."canonical_product_id" IS NOT NULL
        AND c."provider" = 'shopify_storefront'
     UNION
     SELECT pl."product_id"
       FROM "canonical_product_source_links" pl
       JOIN "source_records" sr ON sr."id" = pl."source_record_id"
       JOIN "catalog_source_configs" c ON c."source_id" = sr."source_id"
       JOIN "canonical_products" cp ON cp."id" = pl."product_id"
      WHERE c."provider" = 'shopify_storefront'
        AND cp."description" IS NOT NULL
        AND btrim(sr."payload" ->> 'description') = cp."description"
   );--> statement-breakpoint
-- 1b. The append-only history of those localized descriptions still holds the
--     text. It is append-only on purpose, so the guard is lifted for exactly the
--     rows the ruling requires gone, and only when there are any (an empty
--     purge takes no lock at all). Re-enabled in the same block.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "catalog_localization_revisions" v
     WHERE v."entity_kind" = 'canonical_product'
       AND v."field_key" = 'canonical_product.description'
       AND v."entity_id" IN (
         SELECT r."canonical_product_id"
           FROM "catalog_backfill_records" r
           JOIN "catalog_source_objects" o ON r."subject_key" = 'source_object:' || o."id"
           JOIN "catalog_source_configs" c ON c."source_id" = o."source_id"
          WHERE r."stage" = 'reference_products' AND r."mode" = 'apply'
            AND r."reason_code" = 'reference_product_minted'
            AND r."canonical_product_id" IS NOT NULL
            AND c."provider" = 'shopify_storefront'
         UNION
         SELECT pl."product_id"
           FROM "canonical_product_source_links" pl
           JOIN "source_records" sr ON sr."id" = pl."source_record_id"
           JOIN "catalog_source_configs" c ON c."source_id" = sr."source_id"
           JOIN "canonical_products" cp ON cp."id" = pl."product_id"
          WHERE c."provider" = 'shopify_storefront'
            AND cp."description" IS NOT NULL
            AND btrim(sr."payload" ->> 'description') = cp."description"
       )
  ) THEN
    ALTER TABLE "catalog_localization_revisions"
      DISABLE TRIGGER "catalog_localization_revisions_append_only";
    DELETE FROM "catalog_localization_revisions" v
     WHERE v."entity_kind" = 'canonical_product'
       AND v."field_key" = 'canonical_product.description'
       AND v."entity_id" IN (
         SELECT r."canonical_product_id"
           FROM "catalog_backfill_records" r
           JOIN "catalog_source_objects" o ON r."subject_key" = 'source_object:' || o."id"
           JOIN "catalog_source_configs" c ON c."source_id" = o."source_id"
          WHERE r."stage" = 'reference_products' AND r."mode" = 'apply'
            AND r."reason_code" = 'reference_product_minted'
            AND r."canonical_product_id" IS NOT NULL
            AND c."provider" = 'shopify_storefront'
         UNION
         SELECT pl."product_id"
           FROM "canonical_product_source_links" pl
           JOIN "source_records" sr ON sr."id" = pl."source_record_id"
           JOIN "catalog_source_configs" c ON c."source_id" = sr."source_id"
           JOIN "canonical_products" cp ON cp."id" = pl."product_id"
          WHERE c."provider" = 'shopify_storefront'
            AND cp."description" IS NOT NULL
            AND btrim(sr."payload" ->> 'description') = cp."description"
       );
    ALTER TABLE "catalog_localization_revisions"
      ENABLE TRIGGER "catalog_localization_revisions_append_only";
  END IF;
END
$$;--> statement-breakpoint
-- 2. The product description itself.
UPDATE "canonical_products" p
   SET "description" = NULL, "updated_at" = date_trunc('milliseconds', now())
 WHERE p."description" IS NOT NULL
   AND p."id" IN (
     SELECT r."canonical_product_id"
       FROM "catalog_backfill_records" r
       JOIN "catalog_source_objects" o ON r."subject_key" = 'source_object:' || o."id"
       JOIN "catalog_source_configs" c ON c."source_id" = o."source_id"
      WHERE r."stage" = 'reference_products' AND r."mode" = 'apply'
        AND r."reason_code" = 'reference_product_minted'
        AND r."canonical_product_id" IS NOT NULL
        AND c."provider" = 'shopify_storefront'
     UNION
     SELECT pl."product_id"
       FROM "canonical_product_source_links" pl
       JOIN "source_records" sr ON sr."id" = pl."source_record_id"
       JOIN "catalog_source_configs" c ON c."source_id" = sr."source_id"
      WHERE c."provider" = 'shopify_storefront'
        AND btrim(sr."payload" ->> 'description') = p."description"
   );--> statement-breakpoint
-- 3a. Owed image copies, so nothing is fetched into Oxy after this point.
DELETE FROM "canonical_source_media_imports" q
 USING "source_records" sr, "catalog_source_configs" c
 WHERE q."source_record_id" = sr."id"
   AND c."source_id" = sr."source_id"
   AND c."provider" = 'shopify_storefront';--> statement-breakpoint
-- 3b. The images already copied. Each delete releases its Oxy file through the
--     `canonical_images` file-reference trigger.
DELETE FROM "canonical_images" ci
 USING "source_records" sr, "catalog_source_configs" c
 WHERE ci."source_record_id" = sr."id"
   AND c."source_id" = sr."source_id"
   AND c."provider" = 'shopify_storefront';--> statement-breakpoint
-- 4. The stored payloads. `content_hash` keeps hashing what was RECEIVED, so the
--    next pass writes one fresh, content-free observation per variant and the
--    objects read as "updated" once — harmless.
UPDATE "source_records" sr
   SET "payload" = sr."payload" - 'media' - 'description'
  FROM "catalog_source_configs" c
 WHERE c."source_id" = sr."source_id"
   AND c."provider" = 'shopify_storefront'
   AND sr."payload" IS NOT NULL
   AND ((sr."payload" -> 'media') IS NOT NULL OR (sr."payload" -> 'description') IS NOT NULL);
-- oxy:handwritten-end=purge_scraped_shopify_content
