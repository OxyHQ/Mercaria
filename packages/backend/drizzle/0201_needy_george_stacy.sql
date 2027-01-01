-- oxy:deploy-phase=pre
-- oxy:rollback=derived
-- DAC7 (Council Directive (EU) 2021/514): sellers' tax identifiers, the derived quarterly totals, the 60-day collection workflow and the audit of unmasked reads. Purely additive: four new empty tables and nothing altered, so the image still serving is unaffected.
CREATE TABLE "dac7_access_events" (
	"id" text PRIMARY KEY NOT NULL,
	"operator_oxy_user_id" text NOT NULL,
	"purpose" text NOT NULL,
	"year" integer NOT NULL,
	"sellers_read" integer NOT NULL,
	"owner_type" text,
	"owner_id" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "dac7_access_events_purpose_check" CHECK ("dac7_access_events"."purpose" in ('annual_report', 'seller_request', 'audit')),
	CONSTRAINT "dac7_access_events_owner_type_check" CHECK ("dac7_access_events"."owner_type" in ('user', 'store')),
	CONSTRAINT "dac7_access_events_sellers_read_check" CHECK ("dac7_access_events"."sellers_read" >= 0)
);
--> statement-breakpoint
CREATE TABLE "dac7_collection_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_type" text NOT NULL,
	"owner_id" text NOT NULL,
	"year" integer NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"initial_request_at" timestamp with time zone NOT NULL,
	"first_reminder_at" timestamp with time zone,
	"second_reminder_at" timestamp with time zone,
	"provided_at" timestamp with time zone,
	"action" text,
	"actioned_at" timestamp with time zone,
	"actioned_by_oxy_user_id" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "dac7_collection_requests_owner_type_check" CHECK ("dac7_collection_requests"."owner_type" in ('user', 'store')),
	CONSTRAINT "dac7_collection_requests_status_check" CHECK ("dac7_collection_requests"."status" in ('requested', 'provided', 'actioned')),
	CONSTRAINT "dac7_collection_requests_action_check" CHECK ("dac7_collection_requests"."action" in ('restrict_sales', 'close')),
	CONSTRAINT "dac7_collection_requests_reminders_check" CHECK (("dac7_collection_requests"."second_reminder_at" is null or "dac7_collection_requests"."first_reminder_at" is not null)
        and ("dac7_collection_requests"."first_reminder_at" is null or "dac7_collection_requests"."first_reminder_at" >= "dac7_collection_requests"."initial_request_at")
        and ("dac7_collection_requests"."second_reminder_at" is null or "dac7_collection_requests"."second_reminder_at" >= "dac7_collection_requests"."first_reminder_at")),
	CONSTRAINT "dac7_collection_requests_action_pair_check" CHECK (("dac7_collection_requests"."action" is null) = ("dac7_collection_requests"."actioned_at" is null)
        and ("dac7_collection_requests"."status" <> 'actioned' or "dac7_collection_requests"."action" is not null)),
	CONSTRAINT "dac7_collection_requests_action_after_60_days_check" CHECK ("dac7_collection_requests"."actioned_at" is null or (
        "dac7_collection_requests"."first_reminder_at" is not null
        and "dac7_collection_requests"."second_reminder_at" is not null
        and "dac7_collection_requests"."actioned_at" >= "dac7_collection_requests"."initial_request_at" + interval '60 days'
      )),
	CONSTRAINT "dac7_collection_requests_provided_check" CHECK (("dac7_collection_requests"."status" = 'provided') = ("dac7_collection_requests"."provided_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "dac7_seller_quarters" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_type" text NOT NULL,
	"owner_id" text NOT NULL,
	"year" integer NOT NULL,
	"quarter" integer NOT NULL,
	"currency" text NOT NULL,
	"sales_count" integer NOT NULL,
	"consideration_amount" bigint NOT NULL,
	"fees_amount" bigint NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "dac7_seller_quarters_owner_type_check" CHECK ("dac7_seller_quarters"."owner_type" in ('user', 'store')),
	CONSTRAINT "dac7_seller_quarters_currency_check" CHECK ("dac7_seller_quarters"."currency" in ('FAIR', 'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'CHF', 'CNY', 'SEK', 'NOK', 'DKK', 'PLN', 'MXN', 'BRL', 'INR', 'NZD', 'ZAR', 'SGD', 'HKD', 'AED')),
	CONSTRAINT "dac7_seller_quarters_quarter_check" CHECK ("dac7_seller_quarters"."quarter" between 1 and 4),
	CONSTRAINT "dac7_seller_quarters_year_check" CHECK ("dac7_seller_quarters"."year" between 2023 and 2100),
	CONSTRAINT "dac7_seller_quarters_amounts_check" CHECK ("dac7_seller_quarters"."sales_count" >= 0 and "dac7_seller_quarters"."consideration_amount" >= 0 and "dac7_seller_quarters"."fees_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "seller_tax_profiles" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_type" text NOT NULL,
	"owner_id" text NOT NULL,
	"seller_kind" text NOT NULL,
	"tin" text NOT NULL,
	"tin_country" text NOT NULL,
	"vat_number" text,
	"date_of_birth" date,
	"business_registration_number" text,
	"address_line1" text NOT NULL,
	"address_line2" text,
	"address_city" text NOT NULL,
	"address_region" text,
	"address_postal_code" text NOT NULL,
	"address_country" text NOT NULL,
	"financial_account_identifier" text NOT NULL,
	"provided_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "seller_tax_profiles_owner_type_check" CHECK ("seller_tax_profiles"."owner_type" in ('user', 'store')),
	CONSTRAINT "seller_tax_profiles_seller_kind_check" CHECK ("seller_tax_profiles"."seller_kind" in ('individual', 'entity')),
	CONSTRAINT "seller_tax_profiles_identity_check" CHECK (("seller_tax_profiles"."seller_kind" = 'individual' and "seller_tax_profiles"."date_of_birth" is not null)
        or ("seller_tax_profiles"."seller_kind" = 'entity' and "seller_tax_profiles"."business_registration_number" is not null)),
	CONSTRAINT "seller_tax_profiles_country_check" CHECK (length("seller_tax_profiles"."tin_country") = 2 and length("seller_tax_profiles"."address_country") = 2)
);
--> statement-breakpoint
CREATE INDEX "dac7_access_events_operator_idx" ON "dac7_access_events" USING btree ("operator_oxy_user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "dac7_collection_requests_key" ON "dac7_collection_requests" USING btree ("owner_type","owner_id","year");--> statement-breakpoint
CREATE INDEX "dac7_collection_requests_status_idx" ON "dac7_collection_requests" USING btree ("status","initial_request_at");--> statement-breakpoint
CREATE UNIQUE INDEX "dac7_seller_quarters_key" ON "dac7_seller_quarters" USING btree ("owner_type","owner_id","year","quarter","currency");--> statement-breakpoint
CREATE INDEX "dac7_seller_quarters_year_idx" ON "dac7_seller_quarters" USING btree ("year","owner_type","owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "seller_tax_profiles_owner_key" ON "seller_tax_profiles" USING btree ("owner_type","owner_id");
--> statement-breakpoint
-- oxy:handwritten-begin=dac7_access_events_append_only
-- Who read unmasked tax data is a fact about a moment: append-only, like the seller
-- compliance logs. Reuses the function migration 0199 created.
--   grep -c '^CREATE TRIGGER' drizzle/0201_*.sql   # 1
CREATE TRIGGER dac7_access_events_append_only
  BEFORE UPDATE OR DELETE ON "dac7_access_events"
  FOR EACH ROW EXECUTE FUNCTION mercaria_seller_compliance_append_only();
-- oxy:handwritten-end=dac7_access_events_append_only
