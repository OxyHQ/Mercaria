# Seller legal type, trader verification and illegal-product notices

DSA Articles 30, 31 and 32, and the Omnibus Directive's "trader or private seller"
disclosure. Schema: `db/schema/sellerCompliance.ts` (plus three columns on
`seller_profiles`). Repository: `db/sellerCompliance/sellerComplianceRepository.ts`.
Services: `services/seller-compliance/`. Rules read: [`money`](agent-rules/money.md)
(nothing here touches an amount), [`auth-identity`](agent-rules/auth-identity.md).

## What is recorded

| Table | Lifecycle | What it is |
|---|---|---|
| `seller_type_declarations` | append-only (trigger) | Every time a person declared `trader` or `private`, with the Seller Terms version shown. The newest row is the current answer, mirrored on `seller_profiles.legal_type` by `recordDeclaration`, the only writer. |
| `trader_profiles` | mutable | One per seller (a person or a store): legal name, trade name, address, phone, email, an ID-document **reference**, trade register or a declaration of none, the product-compliance self-certification, and verification method, result and date. |
| `trader_verification_events` | append-only (trigger) | Every submission, verification, correction request, suspension and reinstatement, with the actor. |
| `listing_trader_safety` | mutable | Manufacturer, EU responsible person, warnings, safety information and product identifiers for one listing. |
| `illegal_product_notices` | append-only (trigger) | The six-month public notice of Art. 32(2), with a snapshot of the listing title and trader name. |

No identification document is stored: `trader_profiles.id_document_ref` is an Oxy file
id or an eID reference (`PROTECTED_COLUMNS`), and payment-account details are read from
`provider_accounts`, never copied.

## Who may sell to consumers

- **Publishing a new offer** (`POST /seller/listings`, `POST /seller/drafts/:id/publish`) goes through
  `requireMayPublish`: a declaration first; a declared trader must then be `verified`. A private seller
  whose activity crossed the DAC7 line (30 paid sales in a calendar year) is asked to declare again.
- **Checkout** refuses a seller whose trader profile is `suspended`, inside the existing
  `seller_not_activated` refusal (`merchant-activation/checkout-gate.ts`), so a buyer cannot tell a
  compliance suspension from a pause.
- **Stores** are traders by definition but are not refused at publication: connector imports publish for
  them and would stall on the day this shipped. They are moved through the same correction workflow
  (`requestTraderCorrection`, 14 days, then `suspendTrader`), which is what enforces it.
- An individual who has not yet declared is **not labelled**: a label is a legal claim and Mercaria does
  not know it. They are asked at their next listing.

## Operator desk

`/internal/compliance/*` on `catalog.operate` (no new application role): trader queue and audit trail,
record a verification, request a correction, suspend, reinstate, suspend every lapsed correction window,
correct a declaration, find the buyers of a listing in the last six months and publish the notice.
`GET /legal/illegal-product-notices` is the public list.

## Retention (Art. 30(5))

`endTraderRelationship` sets `relationship_ended_at` and `retain_until` (six months on). Nothing deletes
a row automatically; deleting after `retain_until` is an audited operator action.
