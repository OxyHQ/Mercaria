-- oxy:deploy-phase=pre
-- oxy:rollback=accepted: listings.is_demo and stores.is_demo are rewritten by the two backfill UPDATEs below (the oxy-preview listings and the Acme Supply Co. store). The previous image ignores the new columns entirely, so it needs no schema rollback; dropping the columns discards the flag values, which the same two statements re-derive from the listing tags and the store name
-- SEO M1: one durable flag for demo, preview and test inventory on the three entity kinds that can be published: stores, listings and canonical products. A flagged entity is withdrawn from search engines, sitemaps, structured data, price history and merchant feeds; it is NOT deleted and stays viewable to a shopper already on its page.
ALTER TABLE "stores" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "canonical_products" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Backfill from the two KNOWN datasets only (never from description text): The Oxy Store's illustrative preview catalogue carries the `oxy-preview` tag, and the integration-test storefront is named "Acme Supply Co.". Flagging does not remove either; an operator confirms any removal separately.
UPDATE "listings" SET "is_demo" = true WHERE 'oxy-preview' = ANY("tags");--> statement-breakpoint
UPDATE "stores" SET "is_demo" = true WHERE lower(btrim("name")) in ('acme supply co.', 'acme supply co');
