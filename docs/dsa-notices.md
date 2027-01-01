# Notice and action, statements of reasons and complaints

DSA Articles 16, 17, 20 and 22; Platform-to-Business Regulation Article 4. Schema
`db/schema/dsaNotices.ts`, repository `db/dsaNotices/dsaNoticeRepository.ts`, service
`services/dsa-notices/`. Rules read: [`silent-breakers`](agent-rules/silent-breakers.md) (the three
moderation escapes stay closed), [`auth-identity`](agent-rules/auth-identity.md).

## The flow

1. **Anybody, signed in or not,** submits a notice: `POST /notices` (its own `notices` rate-limit scope).
   Fields: reason (illegal, or against the rules, with an explanation), the exact URL, name and email
   (optional only for a child-abuse report) and the good-faith declaration. The answer is a **receipt**:
   a reference `NA-…`. Mercaria has no outbound email, so the reference is shown on screen; the
   notifier reads the outcome at `GET /notices/:reference`, which carries no personal data.
2. A notifier matching an active `trusted_flaggers` row (email or Oxy account) gets `priority`: the
   operator queue orders priority first, then oldest. The match is by the address given, which is not
   verified, so priority is a queue ordering and never a power.
3. An operator decides (`/internal/dsa/notices/:id/decision`, on `catalog.operate`): **removed**,
   **restricted**, **changes requested** or **no action**. Two statements of reasons are written, one
   for the seller and one for the notifier, in the same transaction as the status change; then the effect
   runs through the existing moderation effects (`restrictListing`, `requestListingChanges`,
   `hideReview`). A notice decision is not a `moderation_enforcements` row, so reversing one is a
   **complaint outcome** (it relists through the same conditional status write the moderation restore uses).
4. A decision moderation already takes through CrowdSource (`enforceOne`) also issues the seller a
   statement (`enforcement-statement.ts`), best-effort and after the enforcement committed.
5. **Complaints** (Art. 20): `POST /notices/complaints` with the statement reference, by the person the
   statement was addressed to, within six months. One that arrives by email to `legal@oxy.so` is logged
   by an operator (`POST /internal/dsa/complaints`, channel `email`) so both channels land in one table.

## What a statement says

Facts, ground (illegal content, or the terms and conditions), whether automated means detected the content
or took the decision, and the redress: the internal complaint system, an out-of-court body (Art. 21) and a
court. It never names the notifier.

## What is protected

`dsa_notices.reporter_name` / `reporter_email` and `dsa_complaints.complainant_email` are in
`PROTECTED_COLUMNS`; the notifier-facing read uses `publicColumns`. `dsa_statements_of_reasons` is
append-only by trigger.
