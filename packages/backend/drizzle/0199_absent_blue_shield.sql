-- oxy:deploy-phase=pre
-- oxy:rollback=derived
-- DSA Art. 30-32: seller legal type (trader / private), trader profiles with their verification trail, per-listing trader safety facts and the public illegal-product notice. Purely additive: every new table is empty and the three new seller_profiles columns are nullable, so the image still serving is unaffected.
CREATE TABLE "illegal_product_notices" (
	"id" text PRIMARY KEY NOT NULL,
	"listing_id" text NOT NULL,
	"product_title" text NOT NULL,
	"trader_name" text NOT NULL,
	"reason" text NOT NULL,
	"redress" text NOT NULL,
	"buyers_found" integer NOT NULL,
	"buyers_notified" integer NOT NULL,
	"operator_oxy_user_id" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "illegal_product_notices_counts_check" CHECK ("illegal_product_notices"."buyers_found" >= "illegal_product_notices"."buyers_notified" and "illegal_product_notices"."buyers_notified" >= 0),
	CONSTRAINT "illegal_product_notices_window_check" CHECK ("illegal_product_notices"."expires_at" > "illegal_product_notices"."published_at")
);
--> statement-breakpoint
CREATE TABLE "listing_trader_safety" (
	"id" text PRIMARY KEY NOT NULL,
	"listing_id" text NOT NULL,
	"manufacturer_name" text NOT NULL,
	"manufacturer_contact" text NOT NULL,
	"eu_responsible_person" text,
	"warnings" text,
	"safety_information" text,
	"product_identifiers" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "listing_trader_safety_identifiers_present_check" CHECK (array_length("listing_trader_safety"."product_identifiers", 1) >= 1),
	CONSTRAINT "listing_trader_safety_text_length_check" CHECK (length("listing_trader_safety"."manufacturer_name") <= 500
        and length("listing_trader_safety"."manufacturer_contact") <= 500
        and ("listing_trader_safety"."warnings" is null or length("listing_trader_safety"."warnings") <= 4000)
        and ("listing_trader_safety"."safety_information" is null or length("listing_trader_safety"."safety_information") <= 4000))
);
--> statement-breakpoint
CREATE TABLE "seller_type_declarations" (
	"id" text PRIMARY KEY NOT NULL,
	"oxy_user_id" text NOT NULL,
	"seller_type" text NOT NULL,
	"previous_type" text,
	"source" text NOT NULL,
	"terms_version" text NOT NULL,
	"actor_oxy_user_id" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "seller_type_declarations_seller_type_check" CHECK ("seller_type_declarations"."seller_type" in ('trader', 'private')),
	CONSTRAINT "seller_type_declarations_previous_type_check" CHECK ("seller_type_declarations"."previous_type" in ('trader', 'private')),
	CONSTRAINT "seller_type_declarations_source_check" CHECK ("seller_type_declarations"."source" in ('first_listing', 'settings', 'reprompt', 'operator')),
	CONSTRAINT "seller_type_declarations_operator_actor_check" CHECK (("seller_type_declarations"."source" = 'operator') = ("seller_type_declarations"."actor_oxy_user_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "trader_profiles" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_type" text NOT NULL,
	"owner_id" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"legal_name" text NOT NULL,
	"trade_name" text,
	"address_line1" text NOT NULL,
	"address_line2" text,
	"address_city" text NOT NULL,
	"address_region" text,
	"address_postal_code" text NOT NULL,
	"address_country" text NOT NULL,
	"phone" text NOT NULL,
	"email" text NOT NULL,
	"id_document_ref" text NOT NULL,
	"register_name" text,
	"register_number" text,
	"no_register_declared" boolean DEFAULT false NOT NULL,
	"product_compliance_certified_at" timestamp with time zone,
	"verification_method" text,
	"verification_result" text,
	"verified_at" timestamp with time zone,
	"correction_due_at" timestamp with time zone,
	"relationship_ended_at" timestamp with time zone,
	"retain_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "trader_profiles_owner_type_check" CHECK ("trader_profiles"."owner_type" in ('user', 'store')),
	CONSTRAINT "trader_profiles_status_check" CHECK ("trader_profiles"."status" in ('draft', 'pending', 'verified', 'correction_requested', 'suspended')),
	CONSTRAINT "trader_profiles_verification_method_check" CHECK ("trader_profiles"."verification_method" in ('official_database', 'supporting_documents', 'eid', 'manual_review')),
	CONSTRAINT "trader_profiles_verification_result_check" CHECK ("trader_profiles"."verification_result" in ('reliable', 'unreliable', 'inconclusive')),
	CONSTRAINT "trader_profiles_register_check" CHECK (("trader_profiles"."no_register_declared" and "trader_profiles"."register_name" is null and "trader_profiles"."register_number" is null)
        or (not "trader_profiles"."no_register_declared" and "trader_profiles"."register_name" is not null and "trader_profiles"."register_number" is not null)
        or (not "trader_profiles"."no_register_declared" and "trader_profiles"."register_name" is null and "trader_profiles"."register_number" is null)),
	CONSTRAINT "trader_profiles_verification_trio_check" CHECK (("trader_profiles"."verification_method" is null) = ("trader_profiles"."verification_result" is null)
        and ("trader_profiles"."verification_method" is null) = ("trader_profiles"."verified_at" is null)),
	CONSTRAINT "trader_profiles_verified_reliable_check" CHECK ("trader_profiles"."status" <> 'verified' or "trader_profiles"."verification_result" = 'reliable'),
	CONSTRAINT "trader_profiles_retention_check" CHECK (("trader_profiles"."relationship_ended_at" is null) = ("trader_profiles"."retain_until" is null)),
	CONSTRAINT "trader_profiles_text_length_check" CHECK (length("trader_profiles"."legal_name") <= 500
        and length("trader_profiles"."phone") <= 500
        and length("trader_profiles"."email") <= 500)
);
--> statement-breakpoint
CREATE TABLE "trader_verification_events" (
	"id" text PRIMARY KEY NOT NULL,
	"trader_profile_id" text NOT NULL,
	"kind" text NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_oxy_user_id" text,
	"method" text,
	"result" text,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "trader_verification_events_kind_check" CHECK ("trader_verification_events"."kind" in ('submitted', 'verified', 'correction_requested', 'corrected', 'suspended', 'reinstated', 'relationship_ended')),
	CONSTRAINT "trader_verification_events_actor_kind_check" CHECK ("trader_verification_events"."actor_kind" in ('seller', 'operator', 'system')),
	CONSTRAINT "trader_verification_events_method_check" CHECK ("trader_verification_events"."method" in ('official_database', 'supporting_documents', 'eid', 'manual_review')),
	CONSTRAINT "trader_verification_events_result_check" CHECK ("trader_verification_events"."result" in ('reliable', 'unreliable', 'inconclusive')),
	CONSTRAINT "trader_verification_events_detail_length_check" CHECK ("trader_verification_events"."detail" is null or length("trader_verification_events"."detail") <= 4000)
);
--> statement-breakpoint
ALTER TABLE "seller_profiles" ADD COLUMN "legal_type" text;--> statement-breakpoint
ALTER TABLE "seller_profiles" ADD COLUMN "legal_type_declared_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "seller_profiles" ADD COLUMN "reprompt_required_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "listing_trader_safety" ADD CONSTRAINT "listing_trader_safety_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trader_verification_events" ADD CONSTRAINT "trader_verification_events_trader_profile_id_trader_profiles_id_fk" FOREIGN KEY ("trader_profile_id") REFERENCES "public"."trader_profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "illegal_product_notices_expires_at_idx" ON "illegal_product_notices" USING btree ("expires_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "illegal_product_notices_listing_id_idx" ON "illegal_product_notices" USING btree ("listing_id");--> statement-breakpoint
CREATE UNIQUE INDEX "listing_trader_safety_listing_id_key" ON "listing_trader_safety" USING btree ("listing_id");--> statement-breakpoint
CREATE INDEX "seller_type_declarations_user_created_at_idx" ON "seller_type_declarations" USING btree ("oxy_user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "trader_profiles_owner_key" ON "trader_profiles" USING btree ("owner_type","owner_id");--> statement-breakpoint
CREATE INDEX "trader_profiles_status_updated_at_idx" ON "trader_profiles" USING btree ("status","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "trader_verification_events_profile_created_at_idx" ON "trader_verification_events" USING btree ("trader_profile_id","created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "seller_profiles" ADD CONSTRAINT "seller_profiles_legal_type_check" CHECK ("seller_profiles"."legal_type" in ('trader', 'private'));
--> statement-breakpoint
-- oxy:handwritten-begin=seller_compliance_append_only
-- A declaration, a verification step and a published illegal-product notice are facts about a
-- moment: a correction is a NEW row, never an edit. Two statements beyond the generated DDL:
--   grep -c '^CREATE FUNCTION' drizzle/0199_*.sql   # 1
--   grep -c '^CREATE TRIGGER' drizzle/0199_*.sql    # 3
CREATE FUNCTION mercaria_seller_compliance_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION
    'seller compliance records are append-only: % on %.% is refused. A correction is a NEW row, never an edit to the record of what was declared or decided.',
    TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER seller_type_declarations_append_only
  BEFORE UPDATE OR DELETE ON "seller_type_declarations"
  FOR EACH ROW EXECUTE FUNCTION mercaria_seller_compliance_append_only();--> statement-breakpoint
CREATE TRIGGER trader_verification_events_append_only
  BEFORE UPDATE OR DELETE ON "trader_verification_events"
  FOR EACH ROW EXECUTE FUNCTION mercaria_seller_compliance_append_only();--> statement-breakpoint
CREATE TRIGGER illegal_product_notices_append_only
  BEFORE UPDATE OR DELETE ON "illegal_product_notices"
  FOR EACH ROW EXECUTE FUNCTION mercaria_seller_compliance_append_only();
-- oxy:handwritten-end=seller_compliance_append_only
