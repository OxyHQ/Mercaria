/**
 * Where the home hero's floating cards rest, as pure geometry.
 *
 * Extracted from `HeroSearch` so the one thing that has gone wrong here — a card
 * placed above the top of its clipped collage — is a number a test can check at
 * every viewport, rather than a picture a person has to look at.
 *
 * Every card is placed by its CENTRE (`HeroCard` translates it by `-width / 2` on
 * both axes), so a card's top edge is its spot's `y` minus half its width.
 */

/** Narrowest (px) a desktop product card gets, so a title has room for two lines. */
const MIN_PRODUCT_CARD_WIDTH = 140;
/** Widest (px) a desktop product card gets. */
const MAX_PRODUCT_CARD_WIDTH = 240;

/** A product card's width: a share of the viewport on desktop, of the stage below it. */
export function productCardWidth(size: {
  viewport: number;
  stage: number;
  desktop: boolean;
}): number {
  return size.desktop
    ? Math.min(Math.max(size.viewport * 0.12, MIN_PRODUCT_CARD_WIDTH), MAX_PRODUCT_CARD_WIDTH)
    : Math.min(size.stage * 0.27, 132);
}

/** A shop card's width on desktop (shop cards are only drawn there). */
export function merchantCardWidth(viewport: number): number {
  return Math.min(viewport * 0.09, 180);
}

/** Clear space (px) kept above the highest card, for its tilt and hover scale. */
export const CARD_TOP_MARGIN = 12;

/** Where the product cards with no circular slot rest, as fractions of the collage. */
const FALLBACK_SPOT_BY_INDEX = {
  1: { x: 0.4, y: 0.28 },
  2: { x: 0.59, y: 0.22 },
} as const;

/** A card's resting centre inside the collage, in px. */
export interface HeroSpot {
  x: number;
  y: number;
}

/** The most cards of each kind the hero shows at once. */
export const HERO_PRODUCT_CARDS = 4;
export const HERO_MERCHANT_CARDS = 4;

/**
 * The reference's circular card position, centred on the search, or `null` when
 * that slot falls below the horizontal (where the wordmark and search are).
 */
export function circularSpot(
  index: number,
  merchant: boolean,
  width: number,
  height: number,
): HeroSpot | null {
  const angle =
    (index - Math.PI * 0.2 - (merchant ? 0 : 0.8) + (index % 2) * Math.PI * 1.3) *
    ((2 * Math.PI) / 10);
  if (Math.sin(angle) > 0) return null;
  const offset = merchant && Math.cos(angle) > 0 ? 20 : !merchant && Math.cos(angle) < 0 ? -50 : 0;
  return {
    x: width * (0.5 + 0.4 * Math.cos(angle)),
    y: height * (0.65 + 0.4 * Math.sin(angle)) + offset,
  };
}

/** A product card's spot: its circular slot, else one of the two fixed ones. */
export function productSpot(index: number, width: number, height: number): HeroSpot {
  const slot = circularSpot(index, false, width, height);
  if (slot) return slot;
  const fallback = FALLBACK_SPOT_BY_INDEX[index === 1 ? 1 : 2];
  return { x: width * fallback.x, y: height * fallback.y };
}

/**
 * How far (px) the cards must be pushed down for the highest one to clear the top
 * of the collage by {@link CARD_TOP_MARGIN}.
 *
 * The collage clips its overflow and is only ever as tall as the window allows,
 * while a card's width grows with the viewport (and its height with that), so on
 * a wide window the highest card's top edge is above the collage: cut off. The
 * collage is made this much taller and every card this much lower, so cards keep
 * their size at every viewport.
 */
export function collageTopClearance(layout: {
  width: number;
  height: number;
  productWidth: number;
  merchantWidth: number;
  productCount: number;
  merchantCount: number;
}): number {
  const tops = [
    ...Array.from({ length: Math.min(HERO_PRODUCT_CARDS, layout.productCount) }, (_, index) => {
      return productSpot(index, layout.width, layout.height).y - layout.productWidth / 2;
    }),
    ...Array.from({ length: Math.min(HERO_MERCHANT_CARDS, layout.merchantCount) }, (_, index) => {
      const spot = circularSpot(index, true, layout.width, layout.height);
      return spot ? [spot.y - layout.merchantWidth / 2] : [];
    }).flat(),
  ];
  return tops.length === 0 ? 0 : Math.max(0, CARD_TOP_MARGIN - Math.min(...tops));
}
