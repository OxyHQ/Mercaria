/**
 * Which Mercaria category a source's own category words file a product under.
 *
 * ## Why this exists
 *
 * Every seeded product was minted with `categoryId: null` (`reference_products`),
 * and the source's category survived only as a string in the record payload
 * (`payload.category`, plus the `openfacts.categories` / `pnns_groups_*` facts) that
 * nothing read. So no category hub had a product under it: `/categories/food-drinks`
 * listed four empty subcategories, the app's category shelf showed nothing, and the
 * category sitemap was empty.
 *
 * ## What it decides, and what it refuses to
 *
 * A PURE function over what the record says: no database, no clock. It returns the
 * slug of a category in `scripts/taxonomy.ts`, or `undefined` — and `undefined` is
 * the common, correct answer. The taxonomy is a consumer-goods shelf (fashion, home,
 * beauty, food, fitness, baby); a Yu-Gi-Oh! card, a Steam game or a litre of diesel
 * has no shelf in it, and filing one under the nearest-sounding category would put a
 * wrong product on a real hub. So:
 *
 *  - **Specific before general.** A coffee is `coffee`, not `food-drinks`; a food
 *    with no child shelf is filed under the PARENT (`food-drinks`), which counts its
 *    descendants' products and lists its own.
 *  - **Gender is never guessed.** A "sneaker" is a women's or a men's sneaker only
 *    when the source's own words say which.
 *  - **Only the vocabulary a source actually publishes.** Open Facts tags
 *    (`en:coffees`), its PNNS food groups, and a Shopify `productType` in English or
 *    Spanish — the providers this catalogue is seeded from.
 *
 * Bump {@link SOURCE_CATEGORY_RULES_VERSION} when a rule changes, so the backfill
 * re-examines products an older rule set left unfiled.
 */

/** The rule set's version; `product_categories` records it beside an "unmapped" verdict. */
export const SOURCE_CATEGORY_RULES_VERSION = 1;

/** A category-bearing fact as a record stores it (`facts[]`: `{ key, value }`). */
export interface SourceCategoryFact {
  readonly key: string;
  readonly value: unknown;
}

/** Everything a record says that could place it on a shelf. */
export interface SourceCategorySignals {
  /** The catalogue source's provider (`open_food_facts`, `shopify_storefront`…). */
  readonly provider?: string | null;
  /** The record's `category` (the provider's single most specific key). */
  readonly category?: string | null;
  readonly facts?: readonly SourceCategoryFact[] | null;
}

/** A verdict: the slug, and the rule that produced it (for the report). */
export interface SourceCategoryVerdict {
  readonly slug: string;
  readonly rule: string;
}

const OPEN_FOOD = 'open_food_facts';
const OPEN_BEAUTY = 'open_beauty_facts';
const OPEN_PRODUCTS = 'open_products_facts';

/** Lower-case, accent-folded, with everything but letters and digits as a space. */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function stringList(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value))
    return value.filter((entry): entry is string => typeof entry === 'string');
  return [];
}

function factValues(signals: SourceCategorySignals, key: string): string[] {
  return (signals.facts ?? [])
    .filter((fact) => fact.key === key)
    .flatMap((fact) => stringList(fact.value));
}

/** `en:dark-chocolates` → `dark-chocolates`: the tag without its language. */
function bareTag(tag: string): string {
  const trimmed = tag.trim().toLowerCase();
  const colon = trimmed.indexOf(':');
  return colon === -1 ? trimmed : trimmed.slice(colon + 1);
}

/** Does any tag match, and none of the excluded words appear in it? */
function anyTag(tags: readonly string[], include: RegExp, exclude?: RegExp): boolean {
  return tags.some((tag) => include.test(tag) && !(exclude?.test(tag) ?? false));
}

// ── Open Facts (food, beauty, general products) ───────────────────────────────

const FOOD_RULES: readonly { slug: string; rule: string; include: RegExp; exclude?: RegExp }[] = [
  {
    slug: 'coffee',
    rule: 'off:coffee',
    include:
      /^(coffees?|instant-coffees?|ground-coffees?|roasted-coffees?|coffee-(beans|capsules|pods)|decaffeinated-coffees?|espressos?)$/u,
  },
  {
    slug: 'tea',
    rule: 'off:tea',
    include:
      /^(teas?|green-teas?|black-teas?|white-teas?|herbal-teas?|tea-bags|infusions?|herbal-infusions?|iced-teas?|matcha)$/u,
  },
  {
    slug: 'candy-chocolate',
    rule: 'off:candy-chocolate',
    include:
      /^(chocolates?|dark-chocolates?|milk-chocolates?|white-chocolates?|chocolate-(bars|candies|confectioneries)|candies|confectioneries|sweets|gummies|gummy-candies|bonbons|lollipops|marshmallows|chewing-gums?|jelly-candies)$/u,
  },
  {
    slug: 'snacks',
    rule: 'off:snacks',
    include:
      /^(snacks|salty-snacks|sweet-snacks|appetizers|chips|crisps|potato-crisps|tortilla-chips|crackers|popcorn|pretzels|extruded-snacks|rice-cakes|biscuits|cookies)$/u,
  },
];

const SUPPLEMENT_TAGS =
  /^(dietary-supplements|food-supplements|nutritional-supplements|protein-powders?)$/u;
const VITAMIN_TAGS = /^(vitamins?|multivitamins?|vitamin-[a-z0-9-]+)$/u;
const SHAKE_TAGS = /^(protein-shakes?|meal-replacement-shakes?|sports-drinks)$/u;
const INFANT_FORMULA_TAGS =
  /^(infant-(milks?|formulas?)|baby-milks?|follow-on-milks?|growing-up-milks?)$/u;
const BABY_FOOD_TAGS = /^(baby-foods?|baby-cereals?|baby-purees?)$/u;

function mapOpenFood(signals: SourceCategorySignals): SourceCategoryVerdict | undefined {
  const tags = [...factValues(signals, 'openfacts.categories'), signals.category ?? '']
    .map(bareTag)
    .filter((tag) => tag !== '');
  const pnns1 = fold(factValues(signals, 'openfacts.pnns_groups_1')[0] ?? '');
  const pnns2 = fold(factValues(signals, 'openfacts.pnns_groups_2')[0] ?? '');

  // Non-food shelves first: a supplement or an infant milk is food to Open Food
  // Facts but belongs on its own shelf.
  if (anyTag(tags, INFANT_FORMULA_TAGS)) return { slug: 'formula', rule: 'off:formula' };
  if (anyTag(tags, SHAKE_TAGS)) return { slug: 'drinks-shakes', rule: 'off:drinks-shakes' };
  if (anyTag(tags, VITAMIN_TAGS)) return { slug: 'vitamins', rule: 'off:vitamins' };
  if (anyTag(tags, SUPPLEMENT_TAGS)) return { slug: 'supplements', rule: 'off:supplements' };
  if (anyTag(tags, BABY_FOOD_TAGS)) return { slug: 'baby-toddler', rule: 'off:baby-food' };

  for (const rule of FOOD_RULES) {
    if (anyTag(tags, rule.include, rule.exclude)) return { slug: rule.slug, rule: rule.rule };
  }
  // The PNNS groups are Open Food Facts' own curated classification.
  if (pnns2 === 'chocolate products' || pnns2 === 'sweets') {
    return { slug: 'candy-chocolate', rule: 'off:pnns-candy-chocolate' };
  }
  if (pnns1 === 'salty snacks' || pnns1 === 'sugary snacks') {
    return { slug: 'snacks', rule: 'off:pnns-snacks' };
  }
  if (pnns2 === 'tea and herbal teas' || pnns2 === 'teas and herbal teas') {
    return { slug: 'tea', rule: 'off:pnns-tea' };
  }
  if (pnns2 === 'coffee') return { slug: 'coffee', rule: 'off:pnns-coffee' };

  // Any other classified food or drink has no child shelf: the parent holds it.
  const classified = tags.length > 0 || (pnns1 !== '' && pnns1 !== 'unknown');
  return classified ? { slug: 'food-drinks', rule: 'off:food' } : undefined;
}

const BEAUTY_RULES: readonly { slug: string; rule: string; include: RegExp }[] = [
  {
    slug: 'perfume-cologne',
    rule: 'obf:perfume',
    include: /^(perfumes?|eaux?-de-(toilette|parfum|cologne)|colognes?|fragrances?|body-mists?)$/u,
  },
  {
    slug: 'hair-styling-products',
    rule: 'obf:hair-styling',
    include:
      /^(hair-(styling|gels?|sprays?|waxes|wax|mousses?|pomades?|styling-products)|hairsprays?)$/u,
  },
  {
    slug: 'anti-aging-kits',
    rule: 'obf:anti-aging',
    include: /^(anti-?(aging|ageing|wrinkle)(-[a-z-]+)?)$/u,
  },
  {
    slug: 'lotion-moisturizer',
    rule: 'obf:lotion',
    include:
      /^(lotions?|body-lotions?|hand-creams?|face-creams?|body-creams?|moisturi[sz]ers?|moisturi[sz]ing-creams?|body-butters?|day-creams?|night-creams?)$/u,
  },
];

function mapOpenBeauty(signals: SourceCategorySignals): SourceCategoryVerdict | undefined {
  const tags = [...factValues(signals, 'openfacts.categories'), signals.category ?? '']
    .map(bareTag)
    .filter((tag) => tag !== '');
  for (const rule of BEAUTY_RULES) {
    if (anyTag(tags, rule.include)) return { slug: rule.slug, rule: rule.rule };
  }
  return tags.length > 0 ? { slug: 'beauty', rule: 'obf:beauty' } : undefined;
}

const PRODUCT_RULES: readonly { slug: string; rule: string; include: RegExp }[] = [
  { slug: 'blankets', rule: 'opf:blankets', include: /^(blankets?|throws?|throw-blankets?)$/u },
  { slug: 'rugs', rule: 'opf:rugs', include: /^(rugs?|carpets?|area-rugs?|doormats?)$/u },
  {
    slug: 'home-fragrances',
    rule: 'opf:home-fragrances',
    include: /^(scented-candles?|candles?|air-fresheners?|incense|home-fragrances?|diffusers?)$/u,
  },
  {
    slug: 'household-appliances',
    rule: 'opf:appliances',
    include: /^(household-appliances|home-appliances|small-appliances|kitchen-appliances)$/u,
  },
];

function mapOpenProducts(signals: SourceCategorySignals): SourceCategoryVerdict | undefined {
  const tags = [...factValues(signals, 'openfacts.categories'), signals.category ?? '']
    .map(bareTag)
    .filter((tag) => tag !== '');
  for (const rule of PRODUCT_RULES) {
    if (anyTag(tags, rule.include)) return { slug: rule.slug, rule: rule.rule };
  }
  return undefined;
}

// ── A Shopify storefront's `productType` (English or Spanish) ─────────────────

const WOMEN = /\b(women|womens|woman|mujer|mujeres|femenin[oa]s?|ladies)\b/u;
const MEN = /\b(men|mens|man|hombre|hombres|masculin[oa]s?)\b/u;

function hasWord(text: string, words: RegExp): boolean {
  return words.test(text);
}

/** `productType` is free text a merchant typed; only unambiguous words map. */
function mapShopify(productType: string): SourceCategoryVerdict | undefined {
  const text = fold(productType);
  if (text === '') return undefined;

  if (hasWord(text, /\b(coffee|cafe|espresso)\b/u))
    return { slug: 'coffee', rule: 'shopify:coffee' };
  if (hasWord(text, /\b(tea|infusion|infusiones|matcha)\b/u))
    return { slug: 'tea', rule: 'shopify:tea' };
  if (hasWord(text, /\b(chocolate|chocolates|bombon|bombones|candy|caramelos)\b/u)) {
    return { slug: 'candy-chocolate', rule: 'shopify:candy-chocolate' };
  }
  if (hasWord(text, /\b(snack|snacks|aperitivos)\b/u))
    return { slug: 'snacks', rule: 'shopify:snacks' };
  if (hasWord(text, /\b(vitamin|vitamins|vitaminas)\b/u))
    return { slug: 'vitamins', rule: 'shopify:vitamins' };
  if (hasWord(text, /\b(supplement|supplements|suplemento|suplementos)\b/u)) {
    return { slug: 'supplements', rule: 'shopify:supplements' };
  }
  if (hasWord(text, /\b(rug|rugs|alfombra|alfombras)\b/u))
    return { slug: 'rugs', rule: 'shopify:rugs' };
  if (hasWord(text, /\b(blanket|blankets|manta|mantas|plaid)\b/u)) {
    return { slug: 'blankets', rule: 'shopify:blankets' };
  }
  if (hasWord(text, /\b(candle|candles|vela|velas|incense|incienso|diffuser|difusor)\b/u)) {
    return { slug: 'home-fragrances', rule: 'shopify:home-fragrances' };
  }
  if (hasWord(text, /\b(perfume|perfumes|fragrance|cologne|colonia|eau)\b/u)) {
    return { slug: 'perfume-cologne', rule: 'shopify:perfume' };
  }
  if (hasWord(text, /\b(moisturizer|moisturiser|lotion|locion|hidratante)\b/u)) {
    return { slug: 'lotion-moisturizer', rule: 'shopify:lotion' };
  }
  if (hasWord(text, /\bhair\b/u) && hasWord(text, /\b(gel|spray|wax|mousse|pomade|styling)\b/u)) {
    return { slug: 'hair-styling-products', rule: 'shopify:hair-styling' };
  }
  if (hasWord(text, /\b(dress|dresses|vestido|vestidos)\b/u)) {
    return { slug: 'dresses', rule: 'shopify:dresses' };
  }

  // Clothing and footwear: a shelf only when the source names the gender.
  const women = hasWord(text, WOMEN);
  const men = !women && hasWord(text, MEN);
  if (!women && !men) return undefined;
  const sneaker = hasWord(
    text,
    /\b(sneaker|sneakers|trainer|trainers|zapatilla|zapatillas|tenis)\b/u,
  );
  const pants = hasWord(
    text,
    /\b(pant|pants|trouser|trousers|jean|jeans|pantalon|pantalones|vaquero|vaqueros)\b/u,
  );
  const shirt = hasWord(text, /\b(shirt|shirts|blouse|blusa|blusas|camisa|camisas)\b/u);
  const tee = hasWord(text, /\b(t shirt|tshirt|tee|tees|camiseta|camisetas)\b/u);
  const hoodie = hasWord(text, /\b(hoodie|hoodies|sweatshirt|sudadera|sudaderas)\b/u);
  if (women) {
    if (sneaker) return { slug: 'sneakers', rule: 'shopify:womens-sneakers' };
    if (pants) return { slug: 'pants', rule: 'shopify:womens-pants' };
    if (shirt || tee) return { slug: 'shirts', rule: 'shopify:womens-shirts' };
    return undefined;
  }
  if (sneaker) return { slug: 'mens-sneakers', rule: 'shopify:mens-sneakers' };
  if (pants) return { slug: 'mens-pants', rule: 'shopify:mens-pants' };
  if (tee) return { slug: 't-shirts', rule: 'shopify:mens-t-shirts' };
  if (hoodie) return { slug: 'hoodies', rule: 'shopify:mens-hoodies' };
  return undefined;
}

/**
 * The category slug one record files its product under, or `undefined`.
 *
 * Every slug it can return is a category of `scripts/taxonomy.ts`
 * (`source-category.test.ts` pins it), so the caller resolves the slug to an id and
 * an id that does not resolve simply files nothing.
 */
export function categorySlugForSource(
  signals: SourceCategorySignals,
): SourceCategoryVerdict | undefined {
  const provider = signals.provider ?? '';
  const category = signals.category ?? '';
  if (category.startsWith('shopify:')) return mapShopify(category.slice('shopify:'.length));
  switch (provider) {
    case OPEN_FOOD:
      return mapOpenFood(signals);
    case OPEN_BEAUTY:
      return mapOpenBeauty(signals);
    case OPEN_PRODUCTS:
      return mapOpenProducts(signals);
    default:
      return undefined;
  }
}
