/**
 * Where a store owner writes to have their store taken off Mercaria.
 *
 * The legal ruling on crawled storefronts: a store Clarity reads has not joined
 * Mercaria, so it must be able to leave — by one obvious contact, in every
 * language the app ships, on every surface that names a store (the footer and
 * the merchant page). One address and one way to build the mailto, so the two
 * surfaces cannot name two different inboxes.
 */
export const STORE_REMOVAL_EMAIL = 'legal@oxy.so';

/** A `mailto:` that opens a message to {@link STORE_REMOVAL_EMAIL}, with an optional subject. */
/** Typed as a `mailto:` template so expo-router's typed routes accept it as an external target. */
export type MailtoHref = `mailto:${string}`;

export function storeRemovalHref(subject?: string): MailtoHref {
  const base: MailtoHref = `mailto:${STORE_REMOVAL_EMAIL}`;
  return subject === undefined || subject.trim() === ''
    ? base
    : (`${base}?subject=${encodeURIComponent(subject)}` satisfies MailtoHref);
}
