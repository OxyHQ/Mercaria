-- oxy:deploy-phase=pre
-- oxy:rollback=derived
-- DSA Art. 16, 17, 20, 22 and P2B Art. 4: notices anybody may submit without an account, trusted flaggers, statements of reasons and complaints. Purely additive: four new empty tables, nothing altered, so the image still serving is unaffected.
CREATE TABLE "dsa_complaints" (
	"id" text PRIMARY KEY NOT NULL,
	"reference" text NOT NULL,
	"statement_id" text NOT NULL,
	"channel" text NOT NULL,
	"complainant_oxy_user_id" text,
	"complainant_email" text,
	"explanation" text NOT NULL,
	"status" text DEFAULT 'received' NOT NULL,
	"outcome" text,
	"outcome_reason" text,
	"decided_at" timestamp with time zone,
	"decided_by_oxy_user_id" text,
	"logged_by_oxy_user_id" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "dsa_complaints_channel_check" CHECK ("dsa_complaints"."channel" in ('web', 'email')),
	CONSTRAINT "dsa_complaints_status_check" CHECK ("dsa_complaints"."status" in ('received', 'decided')),
	CONSTRAINT "dsa_complaints_outcome_check" CHECK ("dsa_complaints"."outcome" in ('upheld', 'reversed')),
	CONSTRAINT "dsa_complaints_contact_check" CHECK ("dsa_complaints"."complainant_oxy_user_id" is not null or "dsa_complaints"."complainant_email" is not null),
	CONSTRAINT "dsa_complaints_decided_check" CHECK (("dsa_complaints"."status" = 'decided') = ("dsa_complaints"."outcome" is not null and "dsa_complaints"."decided_at" is not null)),
	CONSTRAINT "dsa_complaints_text_length_check" CHECK (length("dsa_complaints"."explanation") <= 5000)
);
--> statement-breakpoint
CREATE TABLE "dsa_notices" (
	"id" text PRIMARY KEY NOT NULL,
	"reference" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"exact_url" text NOT NULL,
	"reason_kind" text NOT NULL,
	"explanation" text NOT NULL,
	"reporter_name" text,
	"reporter_email" text,
	"reporter_oxy_user_id" text,
	"csam" boolean DEFAULT false NOT NULL,
	"good_faith_declared_at" timestamp with time zone NOT NULL,
	"priority" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'received' NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by_oxy_user_id" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "dsa_notices_subject_type_check" CHECK ("dsa_notices"."subject_type" in ('listing', 'review', 'seller', 'store')),
	CONSTRAINT "dsa_notices_reason_kind_check" CHECK ("dsa_notices"."reason_kind" in ('illegal', 'rules')),
	CONSTRAINT "dsa_notices_status_check" CHECK ("dsa_notices"."status" in ('received', 'under_review', 'decided')),
	CONSTRAINT "dsa_notices_identity_check" CHECK ("dsa_notices"."csam" or ("dsa_notices"."reporter_name" is not null and "dsa_notices"."reporter_email" is not null)),
	CONSTRAINT "dsa_notices_decided_check" CHECK (("dsa_notices"."status" = 'decided') = ("dsa_notices"."decided_at" is not null)),
	CONSTRAINT "dsa_notices_text_length_check" CHECK (length("dsa_notices"."explanation") <= 5000
        and length("dsa_notices"."exact_url") <= 2048
        and ("dsa_notices"."reporter_name" is null or length("dsa_notices"."reporter_name") <= 500)
        and ("dsa_notices"."reporter_email" is null or length("dsa_notices"."reporter_email") <= 320))
);
--> statement-breakpoint
CREATE TABLE "dsa_statements_of_reasons" (
	"id" text PRIMARY KEY NOT NULL,
	"reference" text NOT NULL,
	"notice_id" text,
	"recipient_kind" text NOT NULL,
	"recipient_oxy_user_id" text,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"decision" text NOT NULL,
	"facts" text NOT NULL,
	"ground_kind" text NOT NULL,
	"ground_detail" text NOT NULL,
	"automated_detection" boolean DEFAULT false NOT NULL,
	"automated_decision" boolean DEFAULT false NOT NULL,
	"issued_by_oxy_user_id" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "dsa_statements_subject_type_check" CHECK ("dsa_statements_of_reasons"."subject_type" in ('listing', 'review', 'seller', 'store')),
	CONSTRAINT "dsa_statements_recipient_kind_check" CHECK ("dsa_statements_of_reasons"."recipient_kind" in ('seller', 'notifier')),
	CONSTRAINT "dsa_statements_decision_check" CHECK ("dsa_statements_of_reasons"."decision" in ('removed', 'restricted', 'changes_requested', 'no_action')),
	CONSTRAINT "dsa_statements_ground_kind_check" CHECK ("dsa_statements_of_reasons"."ground_kind" in ('illegal_content', 'terms_and_conditions')),
	CONSTRAINT "dsa_statements_text_length_check" CHECK (length("dsa_statements_of_reasons"."facts") <= 5000
        and length("dsa_statements_of_reasons"."ground_detail") <= 5000)
);
--> statement-breakpoint
CREATE TABLE "trusted_flaggers" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier_kind" text NOT NULL,
	"identifier" text NOT NULL,
	"name" text NOT NULL,
	"awarded_by_oxy_user_id" text NOT NULL,
	"awarded_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "trusted_flaggers_identifier_kind_check" CHECK ("trusted_flaggers"."identifier_kind" in ('email', 'oxy_user'))
);
--> statement-breakpoint
ALTER TABLE "dsa_complaints" ADD CONSTRAINT "dsa_complaints_statement_id_dsa_statements_of_reasons_id_fk" FOREIGN KEY ("statement_id") REFERENCES "public"."dsa_statements_of_reasons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsa_statements_of_reasons" ADD CONSTRAINT "dsa_statements_of_reasons_notice_id_dsa_notices_id_fk" FOREIGN KEY ("notice_id") REFERENCES "public"."dsa_notices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dsa_complaints_reference_key" ON "dsa_complaints" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "dsa_complaints_status_created_at_idx" ON "dsa_complaints" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "dsa_complaints_statement_idx" ON "dsa_complaints" USING btree ("statement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "dsa_notices_reference_key" ON "dsa_notices" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "dsa_notices_queue_idx" ON "dsa_notices" USING btree ("status","priority" DESC NULLS LAST,"created_at");--> statement-breakpoint
CREATE INDEX "dsa_notices_subject_idx" ON "dsa_notices" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "dsa_statements_of_reasons_reference_key" ON "dsa_statements_of_reasons" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "dsa_statements_recipient_idx" ON "dsa_statements_of_reasons" USING btree ("recipient_oxy_user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "dsa_statements_notice_idx" ON "dsa_statements_of_reasons" USING btree ("notice_id");--> statement-breakpoint
CREATE INDEX "dsa_statements_subject_idx" ON "dsa_statements_of_reasons" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "trusted_flaggers_identifier_key" ON "trusted_flaggers" USING btree ("identifier_kind","identifier") WHERE "trusted_flaggers"."revoked_at" is null;
--> statement-breakpoint
-- oxy:handwritten-begin=dsa_statements_append_only
-- A statement of reasons is a record of what was told to whom: a correction is a NEW
-- statement, never an edit. Reuses the function migration 0199 created.
--   grep -c '^CREATE TRIGGER' drizzle/0200_*.sql   # 1
CREATE TRIGGER dsa_statements_of_reasons_append_only
  BEFORE UPDATE OR DELETE ON "dsa_statements_of_reasons"
  FOR EACH ROW EXECUTE FUNCTION mercaria_seller_compliance_append_only();
-- oxy:handwritten-end=dsa_statements_append_only
