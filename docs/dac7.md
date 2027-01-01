# DAC7: seller information, yearly totals and the annual report

Council Directive (EU) 2021/514. Schema `db/schema/dac7.ts`, repository `db/dac7/dac7Repository.ts`,
services `services/dac7/`. Rules read: [`money`](agent-rules/money.md) (every amount is `bigint` minor
units with a currency CHECK, nothing is converted, the ledger stays the only commission record) and
[`auth-identity`](agent-rules/auth-identity.md).

## What is stored, and what protects it

| Table | What | Protection |
|---|---|---|
| `seller_tax_profiles` | TIN + issuing country, optional VAT number, date of birth (individual) or business registration number (entity), primary address, financial account identifier | `tin`, `date_of_birth` and `financial_account_identifier` are in `PROTECTED_COLUMNS`. **No application-level key**: no new secret was approved, so protection is structural. Seller and store reads return them **masked**; only the operator export returns them in full; every such read writes a `dac7_access_events` row (append-only); they are never logged. The database's own encryption at rest is the only encryption. |
| `dac7_seller_quarters` | Per seller, year, quarter and currency: units sold, consideration, fees withheld | Derived from `orders` and `order_fee_outcomes`, rebuilt idempotently, never edited. |
| `dac7_collection_requests` | The due-diligence workflow | The 60-day rule is a CHECK, not only code. |
| `dac7_access_events` | Who read unmasked data, why, how many sellers | Append-only by trigger. |

## How the totals are computed

- **Sales** are units sold (order line quantities) in orders that reached `paid` or later and were not
  cancelled or wholly refunded. A partly refunded order counts at its gross value.
- **Consideration** is items, less discounts, plus shipping, **excluding tax and before the marketplace
  fee**, in the order's shop currency (what the seller is paid in). The period is the order's creation
  quarter (UTC). Both choices are for tax counsel to confirm.
- **Fees withheld** are `order_fee_outcomes.fee_amount`, the fee the payment's outcome decided: zero for a
  FairCoin sale (ADR 0021). A fee in a currency the seller sold nothing in gets its own row and is never
  added to another currency.
- **The exemption** for a goods seller is fewer than 30 sales **and** consideration of at most EUR 2,000.
  It can only be decided from EUR, because Mercaria holds no defensible FX rate for the period; a seller
  with consideration in another currency is `goodsExempt: null` and is **reported**.

## The 60-day workflow

1. `POST /internal/dac7/requests/open/:year` asks every reportable seller who has no tax profile (idempotent).
2. `POST /internal/dac7/requests/remind` sends the first reminder 21 days after the request and the second
   14 days after the first.
3. `POST /internal/dac7/requests/action` stops new sales for every seller whose request allows it: both
   reminders sent and 60 days since the request. The database refuses it sooner.
4. Saving a tax profile answers every open request of that seller and lifts the stop at once.

Nothing emails (there is no outbound email path): a request and each reminder is an in-app notification, and
the seller's settings screen shows the open request. No worker, flag or variable was added; an operator
runs the schedule.

**"Withholding" is not a payout.** Mercaria does not hold seller funds (Stripe does, on the seller's own
connected account) and this code changes no Stripe setting. A stop refuses NEW sales: the publish gate
(`dac7_information_required`) and checkout, inside the same `seller_not_activated` refusal a paused store gets.

## Export

`GET /internal/dac7/reports/:year` (`payments.operate`; `?format=csv` for CSV) lists every reportable
seller, unmasked, and audits the read. A reportable seller with no or an incomplete profile is **included
and flagged** in `missing`, never dropped. CSV cells that start with `=`, `+`, `-` or `@` are prefixed with
`'`. The seller's copy is `GET /seller/tax/dac7/years/:year` (stores:
`/admin/stores/:storeId/tax/dac7/years/:year`): the same figures, with the identifiers masked.
