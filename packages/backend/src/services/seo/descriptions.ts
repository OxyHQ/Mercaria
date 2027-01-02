/**
 * The meta description and lead paragraph of a page whose entity has no prose
 * of its own (SEO M2: every public template emits a unique, specific one).
 *
 * A brand, a shelf or a shop rarely carries a description, and emitting none
 * leaves a result with whatever snippet a search engine picks. These are built
 * from the entity's NAME and its REAL public count, so they are specific and
 * true — never a template shared by every page. A count of zero gets no
 * sentence at all: "0 products" is a page that should not exist, and the
 * indexability policy is what decides that, not this text.
 *
 * English and static, beside every other server-composed string in this domain.
 */

function countOf(n: number, noun: string): string {
  return `${n.toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`;
}

export function brandDescription(name: string, productCount: number): string {
  return productCount > 0
    ? `${name} on Mercaria: ${countOf(productCount, 'product')} with every seller's price compared on one page.`
    : `${name} on Mercaria.`;
}

export function familyDescription(name: string, productCount: number): string {
  return productCount > 0
    ? `The ${name} line on Mercaria: ${countOf(productCount, 'product')}, each with every seller compared.`
    : `The ${name} line on Mercaria.`;
}

export function merchantDescription(name: string, offerCount: number): string {
  return offerCount > 0
    ? `${name} sells on Mercaria: ${countOf(offerCount, 'offer')} you can compare against other sellers.`
    : `${name} on Mercaria.`;
}

/** `A, B and C`: the list a description names, English and static like the rest. */
function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** How many subcategories a description names before it says "and more". */
const DESCRIPTION_SUBCATEGORIES = 4;

/**
 * A category hub's description: its real item count when it has one, and the
 * subcategories it leads to, named — so two hubs never share a sentence, and a
 * grouping level with no items of its own still says what is beneath it.
 */
export function categoryDescription(
  name: string,
  listingCount: number,
  subcategoryNames: readonly string[] = [],
): string {
  const named = subcategoryNames.slice(0, DESCRIPTION_SUBCATEGORIES);
  const more = subcategoryNames.length > named.length ? ' and more' : '';
  const beneath = named.length === 0 ? '' : ` Browse ${joinNames(named)}${more}.`;
  return listingCount > 0
    ? `Browse ${name} on Mercaria: ${countOf(listingCount, 'item')}, new from shops and secondhand from people.${beneath}`
    : named.length > 0
      ? `Browse ${name} on Mercaria, from ${joinNames(named)}${more}.`
      : `Browse ${name} on Mercaria.`;
}

export function storeDescription(name: string, listingCount: number): string {
  return listingCount > 0
    ? `${name} is a shop on Mercaria with ${countOf(listingCount, 'item')} for sale.`
    : `${name} is a shop on Mercaria.`;
}
