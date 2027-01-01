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

export function categoryDescription(name: string, listingCount: number): string {
  return listingCount > 0
    ? `Browse ${name} on Mercaria: ${countOf(listingCount, 'item')}, new from shops and secondhand from people.`
    : `Browse ${name} on Mercaria.`;
}

export function storeDescription(name: string, listingCount: number): string {
  return listingCount > 0
    ? `${name} is a shop on Mercaria with ${countOf(listingCount, 'item')} for sale.`
    : `${name} is a shop on Mercaria.`;
}
