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

### D5. Mercaria states its own fee on a direct charge, and takes it back on a refund

With `@peable.to/sdk` 8.2.0 an Oxy first-party platform passes the application fee
itself: `payment_intent_data.application_fee_amount`, an integer string in the
session's currency, never above the session total. Mercaria passes **the order's fee
snapshot** — the one definition of its commission (ADR 0001, ADR 0018) — summed over
the seller's orders and capped at the charge, and passes nothing when the snapshot is
zero, absent or in another currency (`directChargeFee`). It is read from the
immutable snapshot, never the outcome, so a converging replay sends the byte-identical
request its idempotency key promises. Peable's own 2% applies only when none is sent.
The fee outcome (`card_direct`, D4) still records what the gateway reports it took.

A refund of a direct charge sends `refund_application_fee: true`, so the fee on the
refunded amount is returned in proportion and ADR 0018 D1's `proportional` policy holds.

**The rate is the owners' decision.** The schedule in force is `marketplace-card` v1
(5% + $0.30, "processing included"), whose snapshot is what would be passed — which on
a direct charge would have the seller pay that AND the provider's processing fee, about
2.9% + $0.30 more. The catalogue therefore carries a **draft** v2 at **2.1%, no fixed
part**: v1 less the processor's fee, the rate at which the seller's all-in cost and
Mercaria's net do not move (`docs/payments.md` §"Pricing on direct charges"). It is
drafted, not activated: activation is an operator act, supersedes v1, and needs every
store and private seller to accept it first. Until it is activated, v1's snapshot is
what a direct charge would pass, so **v2 must be activated BEFORE this deploys**.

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

### D7. Release conditions (why this is not live)

1. **The commission decision** (D5): the owners sign off 2.1% (or another rate), and v2
   is activated — after every store and private seller has accepted it — before deploy.
2. **Every seller who will be charged directly** has accepted the current terms (D6) and
   has an account the gateway accepts for a direct charge. Existing sellers are not
   ready until they do; Peable refuses a session for one that has not
   (`account_not_ready`), which checkout turns into "A seller in this checkout cannot be
   paid yet. Nothing has been charged."
3. **Readiness still requires the transfers capability** (`isPaymentReady`, from the
   platform-charge model). If Peable's direct-charge accounts do not carry it, no seller
   becomes ready: verify in test mode, and relax the condition to the card capability if
   so.
4. **Migration order.** `0200_peable_direct_charges` is a `pre` migration generated after
   `0198_strip_scraped_shopify_payload` (`post`). The migrator skips a `post` migration
   whose journal time is older than a `pre` one of the same deploy, so 0198 must already
   have been applied when this deploys — ship it first, or re-time one of them.
5. The Connect webhook endpoint delivers the direct-charge event types to Mercaria's
   Peable endpoint, in both modes, before the first live charge (Peable ADR 0015 §3).

## Consequences

- Migration 0200 (`pre`): ten provider CHECKs widened, `payments.seller_key` with its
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
