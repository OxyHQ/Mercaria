import type { ExternalPathString } from 'expo-router';
import type { ProductPageOutbound } from '@mercaria/shared-types';

/** The `outbound` branch of a product-page row: a Mercaria redirect path plus the disclosed host. */
type OutboundBranch = Extract<ProductPageOutbound, { kind: 'outbound' }>;

/**
 * What an offer's "Go to <shop>" control must be as a LINK.
 *
 * The href is the Mercaria redirect (`<api>/out/<token>`), never the merchant's
 * address: the server revalidates the offer, re-checks the source's rights,
 * admits the destination and records the click at the moment of the press.
 *
 * `rel` is the value the SERVER sent (`sponsored nofollow noopener`, the one
 * constant `OUTBOUND_LINK_REL`), passed through untouched — it is data so that
 * a policy change reaches every client, and a client that re-spelled it would be
 * the second place that answers "is this link disclosed as paid". `target` is a
 * new tab, which is what makes `noopener` meaningful. Together they are what the
 * web draws as `<a href target="_blank" rel="sponsored nofollow noopener">`.
 *
 * Pure and in `lib/` on purpose: this package's runner cannot mount a component
 * (`vitest.config.ts`), so the part worth asserting is extracted from the JSX.
 */
export function outboundAnchor(
  outbound: Pick<OutboundBranch, 'redirectPath' | 'rel'>,
  apiUrl: string,
): { href: ExternalPathString; target: '_blank'; rel: string } {
  return {
    // An absolute URL on the API host: an EXTERNAL target to the typed router.
    href: `${apiUrl}${outbound.redirectPath}` as ExternalPathString,
    target: '_blank',
    rel: outbound.rel,
  };
}
