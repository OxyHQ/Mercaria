# 0022 — Card sales are direct charges on the seller's own account

- **Status:** Accepted for implementation, 2027-01-01. **Not live:** the release
  conditions below are open, and this change must not deploy until they are met.
- **Amends:** [ADR 0001](0001-stripe-connect-architecture.md) D3 (separate charges
  and transfers) and D4 (one payment per checkout group), [ADR 0009](0009-peable-payment-rail.md)
  D14 (the domain does not move), [ADR 0018](0018-marketplace-commission-on-card-sales.md)
  (the commission and "processing included") and [ADR 0021](0021-one-peable-checkout-per-cart.md)
  D1–D2 (one session per cart, the card as Mercaria's platform charge).
- **Peable side:** Peable's [ADR 0015](https://github.com/OxyHQ/Peable/blob/main/docs/adr/0015-orbit-funds-flow.md)
  §2 (charge ownership) and §3 (fees), and Oxy Terms of Service section 24.3.5.

## Context

Until this ADR a card sale was Mercaria's own charge on the platform balance,
settled to each seller by a transfer (ADR 0001 D3, ADR 0021 D2). Mercaria was the
merchant of record, held the money between charge and transfer, booked every
movement in its ledger and bore the provider's processing fee, recovering it from
the commission (ADR 0018).

Peable's ADR 0015 §2 changes who owns a marketplace charge: a sale by a marketplace
seller, Mercaria's included, is a **direct charge on that seller's connected
account**, with the seller as merchant of record. Peable "groups a multi-seller
card cart by seller and opens one Checkout Session per group", rejects a card
session that names several sellers, and stores the charge's account on the payment
before it is created, so refunds, disputes, webhooks and settlement reads use that
same account. Historical transfers stay reconcilable through their original rows;
new direct payments fund no seller transfer.

Mercaria talks to Peable only. Nothing in this repository names the provider behind
Peable, calls it, or models its objects.

## Decisions

### D1. A marketplace seller's card payment is a direct charge: `peable_direct`

A new payment provider id, `peable_direct`, beside `peable` (the platform charge) and
`peable_faircoin`. It is the same gateway adapter (`peable-provider.ts`): what
differs is the charge's model, which the payment row records and the settlement,
refund, dispute and fee-outcome paths read. A row's provider never changes its
model: `peable` rows, every payment opened before this ADR, keep the platform
charge, the ledger postings and the transfers they were created with, so
reconciliation of the old money is untouched.

A `peable_direct` payment books **no ledger entries** (`PROVIDER_BOOKS_LEDGER`),
makes **no transfer** (`settlePaymentTransfers` returns before resolving the
adapter), reverses none, and holds nothing: the seller is paid by the provider
directly, and Mercaria owes nothing. The ledger stays the only record of the
commission Mercaria itself receives, which on a direct charge is none.

### D2. One payment and one Checkout Session per seller; FairCoin keeps its one

A card cart is grouped by seller, in the cart's own order, and each seller group is
one payment (`payments.seller_key`, unique with the checkout group) opened through
one embedded Checkout Session whose single line names that seller's connected
account. `openCheckoutPayment` returns one handoff per payment; `CheckoutResult.payment`
is the first and `CheckoutResult.payments` lists them all, so a client written
before this ADR still pays every one-seller cart.

A FairCoin-only cart — a `FAIR` cart, or a fiat cart the buyer chose to pay in
FairCoin (`faircoin_exempt`) — stays ONE session with a line per seller, paid in one
multi-output transaction (Peable ADR 0015 §2: "the same cart can still use
FairCoin's multi-recipient transaction when offered as FairCoin-only"). A direct
session the payer switches to FairCoin keeps its seller and becomes `peable_faircoin`.

ADR 0001 D4's atomic funding narrows from the checkout group to the **payment**: a
payment funds exactly the orders stamped with its id (`orders.payment_id`,
`findOrdersFundedBy`). A buyer who pays one seller and abandons another has one
order paid and the other released by the reservation sweep, which now decides per
order's payment. Supervised (child) purchases are approved as one operation over one
payment, so a supervised card cart of several sellers is refused before anything is
reserved, with the remedy the child can act on.

### D3. Refunds, disputes and events name the payment, never an account

Peable stored the charge's account; Mercaria asks for a refund by the payment's
gateway id and learns disputes and refunds from webhooks that carry that id.
A direct refund is the buyer's money coming back from the seller's account: there
is no ledger posting and no transfer reversal (`executeDirectRefund`), with the same
idempotency key and claim on the refund row as the platform path. A dispute on a
direct charge is recorded and attributed to its one order, and is the seller's:
no holding entry, no recovery. Every lookup of "which payment is this gateway
object" tries the three providers in one place (`peable/payment-lookup.ts`).

### D4. The fee outcome records what the gateway took: `card_direct`

`order_fee_outcomes.method` gains `card_direct`. Its `fee_amount` is the payment's
`application_fee_amount` as the gateway reported it, read from the gateway's own
payment when a direct charge succeeds (`ProviderPaymentResult.applicationFeeMinor`),
never computed by Mercaria. The seller's order screen shows it as "Peable
application fee", says the payment provider bills its own processing fee to the
seller, and shows no "you receive" figure (only the seller's own payments know it).

### D5. The rate is 2% of the seller's item subtotal after discounts, stated to Peable per seller

**Decided 2027-01-01 by the owners (Nate): 2% with no fixed part. Amended 2027-01-02:
the base is the seller's item subtotal after discounts — delivery and tax are never in
it.** The first build left the amount unstated, which makes Peable apply its default, 2%
of the WHOLE charge; that took Oxy's commission on delivery and tax, so it was wrong and
is replaced.

Each seller's session now states `payment_intent_data.application_fee_amount` explicitly
(`directChargeFeeMinor`, `services/fees/direct-charge-fee.ts`): 2% (`DIRECT_CHARGE_FEE_BPS`,
the same constant the v2 schedules use) of THAT seller's item subtotal — each line's total
less its item-level discount, across the seller's orders in the charge — rounded half-up
once in minor units and never above that subtotal (nor the charge). It reuses
`calculateFee`, ADR 0018 D1's engine, so the fee charged, the fee the terms describe and
the fee snapshots share one definition. A multi-seller cart computes one per seller. A
seller whose subtotal is zero is sent `"0"`: omitting the field would hand Peable the
default, 2% of whatever delivery and tax remain. `"0"` takes no fee (the published
contract: "Omitted: Peable's default fee. `"0"` takes no fee"), so a zero is always sent.
A FairCoin-only payment states none (0%). The fee outcome (`card_direct`, D4) still records
what the gateway says it took. A direct refund sends `refund_application_fee: true`, so the
application fee on the refunded amount comes back in proportion (ADR 0018 D1's
`proportional` policy).

Peable re-checks the amount when the payer confirms: a discount or quantity change that
leaves the order below the fee is refused, so the fee is taken from the order as it
stands at checkout.

**What it costs, against the break-even.** The seller now also pays the processor's fee
itself (modelled at ADR 0018's 2.9% + $0.30). The break-even against v1 would have been
2.1% with no fixed part, at which neither side moves; at 2% the seller is about 0.1 point
better off and Oxy about 0.1 point worse off (`docs/payments.md` §"Pricing on direct
charges").

The catalogue carries `marketplace-card` and `marketplace-card-individual` **v2 at
200 bps, no fixed part**: the terms a seller accepts, describing the fee Peable takes. It
does not set it. **Activating v2 is an operator dispatch** (`publish-fee-schedules.yml`,
`--activate`), not a migration or a deploy: it supersedes v1, and the script refuses while
any payment-ready store or private seller has not accepted v2.

**Fee base (open, 2027-01-02).** Oxy Legal's Seller Terms 8.2 (version 1.0) and the v2 `merchantSummary`
state the fee as 2% of the **item subtotal after discounts**, never above that subtotal. What Peable takes is
2% of the **whole charge** (`defaultApplicationFee(gross)`, `gross` = the seller's order grand total: items after
discounts, flat delivery and tax), so the two differ by 2% of delivery and tax, and the fee can exceed the subtotal
when `delivery + tax > 49 x subtotal` (for example a fully discounted order that still carries delivery). Charging is
unchanged; either the words or the charge has to move before the terms go live for sellers.

### D6. Seller acceptance of the payment terms

A direct charge is the seller's own, so the seller accepts the agreement set (the Oxy
Terms of Service section 24, the Oxy Privacy Policy and the payment provider's
connected account agreement, one version) in an unticked box. Mercaria relays it on
`connectedAccounts.create` as `tos_acceptance` with the current version taken from
Peable's own `PEABLE_MERCHANT_TERMS_VERSION`, the time, and the request's address and
user agent as evidence — a body can only say `acceptTerms: true`. On an account already
open it records a newer acceptance. The accepted version is stored
(`provider_accounts.terms_version`, read off the account), and **readiness requires the
current version**, so a version bump makes every card seller unready until they accept
again, and checkout refuses them before stock is reserved. The storefront and dashboard
show the box through one shared component (`SellerTermsAcceptance`).

**Existing sellers are re-asked by the migration.** No account has a recorded acceptance
when this ships, and a stored `ready` is a verdict checkout trusts until the next read of
the account, so migration 0202 sets every `ready` card seller with no recorded acceptance
to `action_required` (`activated_at` untouched). A seller who accepts, or whose account the
gateway already holds an acceptance for, becomes `ready` again on the next read. Until
then checkout refuses them before stock is reserved (`seller_not_payment_ready`, "cannot be
paid yet", nothing charged), and their settings screen shows the terms box with a notice
that card payments are paused (`ui.sellerTerms.reaccept`, all twelve locales). Whether a
seller's account is one the gateway accepts for a direct charge cannot be read from the
published account (no field says so): the gateway's `account_not_ready` is the answer, and
checkout turns it into the same message.

### D7. Release conditions (why this is not live)

1. **Activate v2** (D5): an operator dispatch of `publish-fee-schedules.yml` with
   `--activate`, after every payment-ready store and private seller has accepted v2 (the
   script refuses otherwise). Until it is active, sellers' accepted fee terms are still
   v1's "processing included" while direct charges take 2% of the item subtotal — a
   disclosure gap that activation closes. The charge itself is correct either way: the
   fee is stated per seller at checkout, independent of the active schedule.
2. **Every seller who will be charged directly** has accepted the current terms (D6) and
   has an account the gateway accepts for a direct charge. Existing sellers are not
   ready until they do; Peable refuses a session for one that has not
   (`account_not_ready`), which checkout turns into "A seller in this checkout cannot be
   paid yet. Nothing has been charged."
3. **Readiness for a direct charge** is D8: Peable's own `direct_charges_ready` (published in
   `@peable.to/contracts` 6.9.0 / `@peable.to/sdk` 8.3.0) must be `true`, consumed typed and
   failing closed when missing, with the card capability, charges and the current terms beside
   it. A seller is ready only once Peable says a direct charge can be made on their account,
   which includes how the account was configured at the provider — what Mercaria cannot see.
4. The Connect webhook endpoint delivers the direct-charge event types to Mercaria's
   Peable endpoint, in both modes, before the first live charge (Peable ADR 0015 §3).

### D8. Readiness for a direct charge is Peable's `direct_charges_ready`, the card capability and the current terms — never transfers

Amended 2027-01-02. `isPaymentReady` is the ONE place the conjunction is written, and for
a direct charge it is: Peable's own **`direct_charges_ready === true`** (the same check a
payment or Checkout Session makes when it is created, including how the account was
configured at the provider), the account's **card-payments capability active**, **charges
enabled**, the seller's **current terms version** (D6), payouts enabled, nothing due or past
due, and no disabling reason. The platform-charge model's **transfers capability and
`payable`** are no longer conjuncts: an account opened for direct charges carries card
payments only, so requiring them had made every such seller permanently unready.

`direct_charges_ready` is **not optional**. It is the one input that covers what Mercaria
cannot see, and Peable's published contract (6.9.0) makes it a required boolean on the
connected account, so Mercaria reads it typed and **fails closed**: a gateway answer without
it, or with `false`, is not ready however the other parts look, and so is a report that omits
any other conjunct. `under_review` means card payments `pending`. Nothing in Mercaria names
the provider behind Peable.

**Payments opened before this ADR still work.** Their transfers need the transfers
capability a seller may not have, so `settleOneOrder` withholds the transfer (for an
operator and the release sweep) rather than send one the gateway would refuse. Refunds and
reversals of those payments are untouched.

**Stored verdicts refresh.** A verdict is the result of the LAST read of an account, so a
change to the rule leaves each seller's stored state as the old rule made it until
something reads the account again. `connected_account.updated` corrects an account that
changes, and the seller's payments settings re-read a not-ready card account whose last
read is over a minute old (`healStaleCardAccount`), best effort, applying only what the
gateway reports: an account whose terms are not the current version re-derives
`action_required` however often it is read, so a re-read makes no seller ready who has not
accepted.

## Consequences

- Migration 0202 (`pre`): ten provider CHECKs widened, `payments.seller_key` with its
  two unique indexes and a CHECK that `peable_direct` names a seller, the frozen-column
  trigger gains `seller_key`, `order_fee_outcomes.method` gains `card_direct`, and
  `provider_accounts.terms_version`.
- `@peable.to/sdk` 8.2.0 (and `@peable.to/contracts` 6.8.0 for the vocabulary) in the
  backend, storefront and dashboard (two majors; the backend compiled unchanged).
- Storefront and dashboard copy stops saying the platform processes or includes the
  card charge, in every locale (`ui.commercial…sold_by_merchant`,
  `ui.feeTerms.directCharge`, `orders.fee.*`, `settings.payments.fee.directCharge`,
  `payment.sheet.sellerStep`).
- A card cart of several sellers is several payments. The storefront pays them one
  sheet after another, and leaves the checkout only when every payment is over.
- Supervised purchases of several sellers are refused (D2). Retail (Mercaria-sold)
  orders are unchanged: they were never payable through this path.
