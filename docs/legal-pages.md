# Public legal pages

Public, unauthenticated storefront pages that carry Oxy Legal's texts and the
ranking disclosure (DSA Article 27, P2B Regulation Article 5).

| Route | Screen | Content |
| --- | --- | --- |
| `/terms/price-tracker` | `packages/frontend/app/(app)/terms/price-tracker.tsx` | Mercaria Price Tracker Notice (`en`, `es`, `ca`) |
| `/ranking` | `packages/frontend/app/(app)/ranking.tsx` | How ranking works: the eleven parameters and what never affects ranking |

Both are in `APP_ROUTES` (`packages/frontend/public/_seo.js`), or the Worker answers 404.

## Legal text is not locale-bundle copy

The documents live in `packages/frontend/lib/legal/` and are resolved by
`resolveLegalDocument`. A contract is drafted and reviewed by Oxy Legal in the
languages Oxy Legal signs off on, so the body is served in the reader's language
where a text exists and in English otherwise; the page says which. The English
text prevails. The page chrome (titles, notice, link labels) is ordinary copy in
all twelve locale bundles.

- Texts are reproduced verbatim from Oxy Legal, including any draft notice they carry.
- Changing or adding a text is a legal change: route it through Oxy Legal and bump `version` in `documents.ts`.
- The `/ranking` parameters mirror `OFFER_RANKING_SIGNALS` and its prohibitions mirror
  `OFFER_FORBIDDEN_RANKING_SIGNALS` (`docs/offer-ranking.md`); change them together.

Links: footer, search, the comparison and the product page's offer list (How ranking works; the footer, comparison and offer list also link the Price Tracker Notice).

## Buyer Terms and Seller Terms are switched off

Oxy Legal requires that the Buyer Terms and Seller Terms are not publicly reachable or
linked until direct charges through Peable are live in production, because the texts
state that Oxy never holds user funds. So `/terms/buyers` and `/terms/sellers` are
unrouted (the Worker answers 404) and nothing links to them. The texts stay in
`packages/frontend/lib/legal/` (`buyer-terms.*.ts`, `seller-terms.*.ts`, and the
`buyer-terms` / `seller-terms` entries of `LEGAL_DOCUMENTS`) so they are ready to switch on.

To switch them on once direct charges are live, and only then:

1. Add `app/(app)/terms/buyers.tsx` (`<LegalDocumentPage id="buyer-terms" path="/terms/buyers" />`) and
   `app/(app)/terms/sellers.tsx` (`id="seller-terms"`, `path="/terms/sellers"`).
2. Add both paths to `APP_ROUTES` in `packages/frontend/public/_seo.js`, and the two screens to
   `NON_PUBLIC_SCREENS` in `seo-routes.test.ts`.
3. Restore the links: footer rows, the cart, `/sell`, seller payment setup and `/ranking`, plus the locale
   keys `shell.footer.links.buyerTerms`, `shell.footer.links.sellerTerms` and `ranking.termsLink` in
   all twelve bundles (`git show a3f60a193` has the English and translated strings).
