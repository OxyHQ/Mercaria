/**
 * The source-category mapper: what files under a Mercaria shelf, and what must not.
 */

import { describe, expect, it } from 'vitest';
import { TAXONOMY } from '../../../scripts/taxonomy.js';
import { categorySlugForSource, type SourceCategorySignals } from '../source-category.js';

function off(tags: string[], pnns1?: string, pnns2?: string, provider = 'open_food_facts') {
  return {
    provider,
    category: tags[tags.length - 1],
    facts: [
      { key: 'openfacts.categories', value: tags },
      ...(pnns1 === undefined ? [] : [{ key: 'openfacts.pnns_groups_1', value: pnns1 }]),
      ...(pnns2 === undefined ? [] : [{ key: 'openfacts.pnns_groups_2', value: pnns2 }]),
    ],
  } satisfies SourceCategorySignals;
}

const slugOf = (signals: SourceCategorySignals) => categorySlugForSource(signals)?.slug;

describe('Open Food Facts', () => {
  it('files the most specific shelf the tags name', () => {
    expect(slugOf(off(['en:beverages', 'en:hot-beverages', 'en:coffees']))).toBe('coffee');
    expect(slugOf(off(['en:beverages', 'en:teas', 'en:green-teas']))).toBe('tea');
    expect(slugOf(off(['en:snacks', 'en:sweet-snacks', 'en:chocolates']))).toBe('candy-chocolate');
    expect(slugOf(off(['en:snacks', 'en:salty-snacks', 'en:chips-and-fries']))).toBe('snacks');
    expect(slugOf(off(['en:dietary-supplements']))).toBe('supplements');
    expect(slugOf(off(['en:infant-milks']))).toBe('formula');
  });

  it('falls back to the PNNS groups, then to the parent shelf', () => {
    expect(slugOf(off(['en:foo'], 'Sugary snacks', 'Chocolate products'))).toBe('candy-chocolate');
    expect(slugOf(off(['en:foo'], 'Salty snacks'))).toBe('snacks');
    // A gazpacho has no child shelf: the parent holds it.
    expect(slugOf(off(['en:plant-based-foods', 'en:gazpachos'], 'Composite foods'))).toBe(
      'food-drinks',
    );
  });

  it('files nothing for an unclassified product', () => {
    expect(categorySlugForSource({ provider: 'open_food_facts', facts: [] })).toBeUndefined();
    expect(slugOf(off([], 'unknown'))).toBeUndefined();
  });

  it('does not take a coffee-flavoured yogurt for coffee, nor a chocolate spread for candy', () => {
    expect(slugOf(off(['en:dairies', 'en:coffee-yogurts']))).toBe('food-drinks');
    expect(slugOf(off(['en:spreads', 'en:chocolate-spreads']))).toBe('food-drinks');
  });
});

describe('Open Beauty Facts and Open Products Facts', () => {
  it('files beauty products on their shelf, or the parent', () => {
    expect(slugOf(off(['en:perfumes'], undefined, undefined, 'open_beauty_facts'))).toBe(
      'perfume-cologne',
    );
    expect(slugOf(off(['en:body-lotions'], undefined, undefined, 'open_beauty_facts'))).toBe(
      'lotion-moisturizer',
    );
    expect(slugOf(off(['en:shampoos'], undefined, undefined, 'open_beauty_facts'))).toBe('beauty');
  });

  it('files only the home shelves it can name', () => {
    expect(slugOf(off(['en:blankets'], undefined, undefined, 'open_products_facts'))).toBe(
      'blankets',
    );
    expect(slugOf(off(['en:rugs'], undefined, undefined, 'open_products_facts'))).toBe('rugs');
    expect(
      slugOf(off(['en:gadgets'], undefined, undefined, 'open_products_facts')),
    ).toBeUndefined();
  });

  it('files nothing for pet food: the taxonomy has no pet shelf', () => {
    expect(
      slugOf(off(['en:dog-foods'], undefined, undefined, 'open_pet_food_facts')),
    ).toBeUndefined();
  });
});

describe('a Shopify storefront productType', () => {
  const shop = (type: string): SourceCategorySignals => ({
    provider: 'shopify_storefront',
    category: `shopify:${type}`,
  });

  it('maps unambiguous words in English and Spanish', () => {
    expect(slugOf(shop('Coffee'))).toBe('coffee');
    expect(slugOf(shop('Café de especialidad'))).toBe('coffee');
    expect(slugOf(shop('Alfombra'))).toBe('rugs');
    expect(slugOf(shop('Vestidos'))).toBe('dresses');
  });

  it('never guesses a gender', () => {
    expect(slugOf(shop('Sneakers'))).toBeUndefined();
    expect(slugOf(shop('Zapatillas'))).toBeUndefined();
    expect(slugOf(shop('Women Sneakers'))).toBe('sneakers');
    expect(slugOf(shop('Zapatillas hombre'))).toBe('mens-sneakers');
    expect(slugOf(shop('Camiseta'))).toBeUndefined();
    expect(slugOf(shop('Camiseta hombre'))).toBe('t-shirts');
  });
});

describe('a productType in another script', () => {
  const shop = (type: string): SourceCategorySignals => ({
    provider: 'shopify_storefront',
    category: `shopify:${type}`,
  });

  // The fold keeps ASCII words only, so a productType written in another script
  // folds to nothing and files NOTHING — never a shelf chosen from mangled text —
  // while a Latin keyword beside it still maps. One fixture per shipped script.
  const SCRIPTS: readonly [string, string][] = [
    ['Arabic', 'قهوة'],
    ['Bengali', 'কফি'],
    ['Cyrillic', 'кофе'],
    ['Devanagari', 'कॉफ़ी'],
    ['Han', '咖啡'],
    ['Hiragana', 'こーひー'],
    ['Katakana', 'コーヒー'],
  ];

  it.each(SCRIPTS)(
    'files nothing for %s text alone, and keeps a Latin keyword beside it',
    (_name, word) => {
      expect(slugOf(shop(word))).toBeUndefined();
      expect(slugOf(shop(`${word} Coffee`))).toBe('coffee');
    },
  );

  it('folds Latin accents before matching', () => {
    expect(slugOf(shop('CAFÉ'))).toBe('coffee');
    expect(slugOf(shop('Infusión'))).toBe('tea');
    expect(slugOf(shop('Infusiones'))).toBe('tea');
  });
});

describe('what has no shelf', () => {
  it('leaves trading cards, games and fuel unfiled', () => {
    for (const provider of [
      'ygoprodeck',
      'scryfall',
      'tcgdex',
      'steam_store',
      'gog_catalog',
      'miteco_fuel',
    ]) {
      expect(categorySlugForSource({ provider, category: 'trading_cards/yugioh' })).toBeUndefined();
    }
  });
});

describe('every slug the mapper can return is a category of the taxonomy', () => {
  const slugs = new Set(
    TAXONOMY.flatMap((category) =>
      category.listing === 'shopper_facing'
        ? [category.slug, ...category.children.map((child) => child.slug)]
        : [category.slug],
    ),
  );
  it('holds for a broad sample of inputs', () => {
    const samples: SourceCategorySignals[] = [
      off(['en:coffees']),
      off(['en:teas']),
      off(['en:chocolates']),
      off(['en:snacks']),
      off(['en:dietary-supplements']),
      off(['en:vitamins']),
      off(['en:protein-shakes']),
      off(['en:infant-milks']),
      off(['en:baby-foods']),
      off(['en:gazpachos'], 'Composite foods'),
      off(['en:perfumes'], undefined, undefined, 'open_beauty_facts'),
      off(['en:hair-gels'], undefined, undefined, 'open_beauty_facts'),
      off(['en:anti-aging-creams'], undefined, undefined, 'open_beauty_facts'),
      off(['en:body-lotions'], undefined, undefined, 'open_beauty_facts'),
      off(['en:shampoos'], undefined, undefined, 'open_beauty_facts'),
      off(['en:blankets'], undefined, undefined, 'open_products_facts'),
      off(['en:rugs'], undefined, undefined, 'open_products_facts'),
      off(['en:candles'], undefined, undefined, 'open_products_facts'),
      off(['en:household-appliances'], undefined, undefined, 'open_products_facts'),
      ...[
        'Coffee',
        'Tea',
        'Chocolate',
        'Snack',
        'Vitamin',
        'Supplement',
        'Rug',
        'Blanket',
        'Candle',
        'Perfume',
        'Lotion',
        'Hair gel',
        'Dress',
        'Women sneakers',
        'Women pants',
        'Women shirt',
        'Men sneakers',
        'Men pants',
        'Men tee',
        'Men hoodie',
      ].map((type) => ({ provider: 'shopify_storefront', category: `shopify:${type}` })),
    ];
    const returned = samples.map((signals) => categorySlugForSource(signals)?.slug);
    expect(returned.every((slug) => slug !== undefined)).toBe(true);
    for (const slug of returned) expect(slugs.has(slug as string), String(slug)).toBe(true);
  });
});
