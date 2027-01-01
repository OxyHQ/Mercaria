-- oxy:deploy-phase=pre
-- oxy:rollback=restore: the ten provider CHECKs are in 0191, which last widened them, and order_fee_outcomes_method_check is in 0194; re-adding those narrower forms fails against any row already naming peable_direct or card_direct. payments.seller_key and provider_accounts.terms_version are additive and its two unique indexes replace payments_checkout_group_id_key (0004-era definition: UNIQUE(checkout_group_id) WHERE provider <> 'external'), which cannot be restored once a checkout group holds two direct payments; the provider_accounts_reaccept_terms UPDATE is a one-way data change (sellers return to ready on their next read of an account whose acceptance the gateway holds, or when they accept)
-- ADR 0022: `peable_direct`, the card as a direct charge on the seller's own connected account — one payment per seller of a checkout group (payments.seller_key) — and `card_direct`, the fee outcome that records Peable's application fee as the provider booked it.
ALTER TABLE "orders" DROP CONSTRAINT "orders_payment_provider_check";--> statement-breakpoint
ALTER TABLE "refunds" DROP CONSTRAINT "refunds_provider_check";--> statement-breakpoint
ALTER TABLE "disputes" DROP CONSTRAINT "disputes_provider_check";--> statement-breakpoint
ALTER TABLE "payment_attempts" DROP CONSTRAINT "payment_attempts_provider_check";--> statement-breakpoint
ALTER TABLE "payment_provider_events" DROP CONSTRAINT "payment_provider_events_provider_check";--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_provider_check";--> statement-breakpoint
ALTER TABLE "payouts" DROP CONSTRAINT "payouts_provider_check";--> statement-breakpoint
ALTER TABLE "provider_accounts" DROP CONSTRAINT "provider_accounts_provider_check";--> statement-breakpoint
ALTER TABLE "transfers" DROP CONSTRAINT "transfers_provider_check";--> statement-breakpoint
ALTER TABLE "order_fee_outcomes" DROP CONSTRAINT "order_fee_outcomes_method_check";--> statement-breakpoint
ALTER TABLE "payment_discrepancies" DROP CONSTRAINT "payment_discrepancies_provider_check";--> statement-breakpoint
DROP INDEX "payments_checkout_group_id_key";--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "seller_key" text;--> statement-breakpoint
ALTER TABLE "provider_accounts" ADD COLUMN "terms_version" text;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_checkout_group_seller_key_key" ON "payments" USING btree ("checkout_group_id","seller_key") WHERE "payments"."seller_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_checkout_group_id_key" ON "payments" USING btree ("checkout_group_id") WHERE "payments"."provider" <> 'external' and "payments"."seller_key" is null;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_provider_check" CHECK ("orders"."payment_provider" in ('external', 'manual_pos', 'mock', 'peable', 'peable_direct', 'peable_faircoin'));--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_provider_check" CHECK ("refunds"."provider" in ('external', 'manual_pos', 'mock', 'peable', 'peable_direct', 'peable_faircoin'));--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_provider_check" CHECK ("disputes"."provider" in ('external', 'manual_pos', 'mock', 'peable', 'peable_direct', 'peable_faircoin'));--> statement-breakpoint
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_provider_check" CHECK ("payment_attempts"."provider" in ('external', 'manual_pos', 'mock', 'peable', 'peable_direct', 'peable_faircoin'));--> statement-breakpoint
ALTER TABLE "payment_provider_events" ADD CONSTRAINT "payment_provider_events_provider_check" CHECK ("payment_provider_events"."provider" in ('external', 'manual_pos', 'mock', 'peable', 'peable_direct', 'peable_faircoin'));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_direct_seller_key_check" CHECK ("payments"."provider" <> 'peable_direct' or "payments"."seller_key" is not null);--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_provider_check" CHECK ("payments"."provider" in ('external', 'manual_pos', 'mock', 'peable', 'peable_direct', 'peable_faircoin'));--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_provider_check" CHECK ("payouts"."provider" in ('external', 'manual_pos', 'mock', 'peable', 'peable_direct', 'peable_faircoin'));--> statement-breakpoint
ALTER TABLE "provider_accounts" ADD CONSTRAINT "provider_accounts_provider_check" CHECK ("provider_accounts"."provider" in ('external', 'manual_pos', 'mock', 'peable', 'peable_direct', 'peable_faircoin'));--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_provider_check" CHECK ("transfers"."provider" in ('external', 'manual_pos', 'mock', 'peable', 'peable_direct', 'peable_faircoin'));--> statement-breakpoint
ALTER TABLE "order_fee_outcomes" ADD CONSTRAINT "order_fee_outcomes_method_check" CHECK ("order_fee_outcomes"."method" in ('card', 'card_direct', 'faircoin'));--> statement-breakpoint
ALTER TABLE "payment_discrepancies" ADD CONSTRAINT "payment_discrepancies_provider_check" CHECK ("payment_discrepancies"."provider" in ('external', 'manual_pos', 'mock', 'peable', 'peable_direct', 'peable_faircoin'));--> statement-breakpoint

-- Every statement below is HAND-WRITTEN (drizzle-kit models no trigger) and
-- anchored between `-- oxy:handwritten-begin=<name>` and its matching end marker:
--   grep -c '^-- oxy:handwritten-begin=' drizzle/0202_peable_direct_charges.sql   # 2

-- oxy:handwritten-begin=payments_snapshot_seller_key_immutable
-- A direct payment's seller is part of its snapshot: the charge was made to that
-- account and a later rewrite would point refunds and disputes at another one.
DROP TRIGGER "payments_snapshot_immutable" ON "payments";--> statement-breakpoint
CREATE TRIGGER payments_snapshot_immutable
  BEFORE UPDATE ON "payments"
  FOR EACH ROW EXECUTE FUNCTION mercaria_commerce_snapshot_columns_immutable(
    'checkout_group_id', 'buyer_oxy_user_id', 'order_id', 'seller_key',
    'presentment_amount', 'presentment_currency',
    'platform_amount', 'platform_currency', 'platform_rate_from',
    'platform_rate_to', 'platform_rate_rate', 'platform_rate_provider',
    'platform_rate_as_of');
-- oxy:handwritten-end=payments_snapshot_seller_key_immutable

-- oxy:handwritten-begin=provider_accounts_reaccept_terms
-- ADR 0022 D6: a direct charge is the seller's own, so every card seller must accept
-- the payment terms before they can be charged. No existing account has a recorded
-- acceptance (the column is new), and a stored `ready` is a verdict the checkout gate
-- trusts until the next read of the account — so the sellers who were ready under the
-- platform-charge model are made `action_required` HERE, not left to the next sync to
-- notice. The next read of the gateway's account restores `ready` for any seller whose
-- acceptance it already holds; everything else waits for the seller's own tick.
-- `activated_at` is untouched: the date a seller was first able to sell is history.
UPDATE "provider_accounts"
   SET "onboarding_state" = 'action_required', "updated_at" = now()
 WHERE "provider" = 'peable'
   AND "country" IS NOT NULL
   AND "terms_version" IS NULL
   AND "onboarding_state" = 'ready'
   AND "revoked_at" IS NULL;
-- oxy:handwritten-end=provider_accounts_reaccept_terms
