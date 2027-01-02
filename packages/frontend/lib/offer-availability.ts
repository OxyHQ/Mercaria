/**
 * The availability vocabulary, as KEYS.
 *
 * A `switch` returning English would be evaluated per render and would still be
 * English; a map of KEYS is resolved at the render site against the locale in
 * force. An availability the server publishes and this map does not name falls
 * to the "not published" key, which is the same answer the `default` gave.
 *
 * Shared by the product page's offer rows and the search results, so one word
 * for "out of stock" is spelled once. Declared and THEN frozen rather than
 * `Object.freeze({ … })`: the i18n guard's key reader matches a `const X = { … }`
 * initializer, and a call expression is not one.
 */
export const OFFER_AVAILABILITY_TEXT_KEYS: Readonly<Record<string, string | undefined>> = {
  in_stock: 'offer.availability.inStock',
  out_of_stock: 'offer.availability.outOfStock',
  preorder: 'offer.availability.preorder',
  unavailable: 'offer.availability.unavailable',
};
Object.freeze(OFFER_AVAILABILITY_TEXT_KEYS);

export const OFFER_AVAILABILITY_UNKNOWN_KEY = 'offer.availability.notPublished';
