# Public legal pages

Public, unauthenticated storefront pages that carry Oxy Legal's texts and the
ranking disclosure (DSA Article 27, P2B Regulation Article 5).

| Route | Screen | Content |
| --- | --- | --- |
| `/terms/buyers` | `packages/frontend/app/(app)/terms/buyers.tsx` | Mercaria Buyer Terms (`en`, `es`, `ca`) |
| `/terms/sellers` | `packages/frontend/app/(app)/terms/sellers.tsx` | Mercaria Seller Terms (`en`, `es`, `ca`) |
| `/terms/price-tracker` | `packages/frontend/app/(app)/terms/price-tracker.tsx` | Mercaria Price Tracker Notice (`en`, `es`, `ca`) |
| `/ranking` | `packages/frontend/app/(app)/ranking.tsx` | How ranking works: the eleven parameters and what never affects ranking |

Both are in `APP_ROUTES` (`packages/frontend/public/_seo.js`), or the Worker answers 404.

`/terms/buyers` and `/terms/sellers` are also listed in the `static` sitemap (`STATIC_LEGAL_PATHS` in
`packages/backend/src/services/seo/sitemap.ts`), at the same canonical the page sets for itself;
`legal-sitemap.test.ts` keeps that list, the screens and `APP_ROUTES` in step.

## Legal text is not locale-bundle copy

The documents live in `packages/frontend/lib/legal/` and are resolved by
`resolveLegalDocument`. A contract is drafted and reviewed by Oxy Legal in the
languages Oxy Legal signs off on, so the body is served in the reader's language
where a text exists and in English otherwise; the page says which. The English
text prevails. The page chrome (titles, notice, link labels) is ordinary copy in
all twelve locale bundles.

- Texts are reproduced verbatim from Oxy Legal. The Buyer Terms and Seller Terms are final (version 1.0, effective
  2 January 2027); the Price Tracker Notice still carries its draft notice.
- Changing or adding a text is a legal change: route it through Oxy Legal and bump `version` in `documents.ts`.
- Seller Terms clause 8.2 states the card-sale fee: 2% of the item subtotal after discounts, no fixed part, never
  more than that subtotal, returned in proportion on a refund, and the provider's processing fees deducted from the
  seller's own account separately (ADR 0022 D5). The fee catalogue's v2 `merchantSummary` and `ui.feeTerms.*` say the
  same. Change them together, in all three languages, and bump `version`. **Open:** Peable takes 2% of the whole
  charge, delivery and tax included, which is not the subtotal this clause names (ADR 0022 D5, "Fee base").
- The `/ranking` parameters mirror `OFFER_RANKING_SIGNALS` and its prohibitions mirror
  `OFFER_FORBIDDEN_RANKING_SIGNALS` (`docs/offer-ranking.md`); change them together.

Links: footer, cart (Buyer Terms), seller onboarding and seller payment setup (Seller Terms), search, the comparison and the product page's offer list (How ranking works; the comparison and offer list also link the Price Tracker Notice).
