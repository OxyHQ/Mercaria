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

/**
 * The constants of a card's motion, in ONE place: `HeroCard` animates with them
 * and the clearance below is derived from them, so the room the collage leaves
 * cannot drift from the motion it has to hold.
 */
/** The CSS `perspective()` (px) every card is drawn with. */
export const CARD_PERSPECTIVE = 1000;
/** A card turns about its vertical axis by this much (degrees) while it rotates out. */
export const CARD_TURN_DEGREES = 90;
/** The pointer tilts a card by up to this much (degrees) about either axis. */
export const CARD_TILT_DEGREES = 15;
/** A card under the pointer grows by this factor. */
export const CARD_HOVER_SCALE = 1.025;

/** Clear space (px) left above the highest card on top of its motion's reach (a shadow, a rounding). */
export const CARD_TOP_MARGIN = 4;

/**
 * The height (px) of a product card's text and padding, below its square image:
 * the card's border and 12px padding (2 + 24), the 8px gap, the image's own
 * inset (−26), and a block of a two-line title (32), a two-line price (32), the
 * "Sold out" label (20) and the block's gaps and bottom padding (16) — the
 * tallest a card gets, so the room is enough for the card that needs it and a
 * shorter one only has a little more than it needs.
 */
const PRODUCT_CARD_CHROME = 104;

/** The tallest a product card of this width gets (px). */
export function productCardHeight(width: number): number {
  return width + PRODUCT_CARD_CHROME;
}

/** A shop card is a square (its logo or name on its colour). */
export function merchantCardHeight(width: number): number {
  return width;
}

/**
 * How far (px) above its resting top edge a card's drawn edge can reach while it
 * moves: the room the collage has to leave above it so no card is ever cut off.
 *
 * `HeroCard` composes `perspective`, then a translation, then the turns and the
 * scale. The turns and the scale act about the card's own centre; the
 * translation then lifts the card half its width above that centre; and the
 * perspective, last, magnifies everything about the CENTRE's position
 * (its vanishing point) by `1 / (1 − z / perspective)` for a point `z` toward
 * the viewer. So the top edge — a lever of half the card's height plus that
 * half width above the vanishing point — is drawn `G` times further from it
 * whenever part of the card has come toward the viewer, and a card turned edge-on
 * brings its near side half its width (and the tilt, a little more) toward it:
 *
 *     drawn top = (scale · height/2 · cos(tilt) + width/2) · G
 *     rests at  = height/2 + width/2
 *
 * The lever is why a wide, tall card mid-turn reaches far above where it rests
 * (18px for a 140px card with a two-line title, 42px for a 230px one) while the
 * same card at rest, or in the middle of its cycle, needs nothing. The tilt is
 * tried across its whole range because it shortens the edge (`cos`) and brings it
 * nearer (`sin`) at once.
 */
export function cardTopReach(width: number, height: number): number {
  const lever = (CARD_HOVER_SCALE * height) / 2;
  const restsAt = height / 2 + width / 2;
  let reach = 0;
  const steps = 5;
  for (let step = 0; step <= steps; step++) {
    const tilt = (((CARD_TILT_DEGREES * Math.PI) / 180) * step) / steps;
    const nearest = Math.hypot((CARD_HOVER_SCALE * width) / 2, lever * Math.sin(tilt));
    const drawnAt = (lever * Math.cos(tilt) + width / 2) / (1 - nearest / CARD_PERSPECTIVE);
    reach = Math.max(reach, drawnAt - restsAt);
  }
  return reach;
}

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
 * of the collage by {@link CARD_TOP_MARGIN} at the TOP OF ITS MOTION, not only at
 * rest ({@link cardTopReach}).
 *
 * The collage clips its overflow and is only ever as tall as the window allows,
 * while a card's width grows with the viewport (and its height with that), so on
 * a wide window the highest card's top edge is above the collage: cut off. And a
 * card that fits at rest is drawn taller than it rests while it turns out and the
 * pointer tilts it, more so the taller it is (a card with a "Sold out" label is
 * taller than one without). The collage is made this much taller and every card
 * this much lower, so cards keep their size at every viewport.
 */
export function collageTopClearance(layout: {
  width: number;
  height: number;
  productWidth: number;
  merchantWidth: number;
  productCount: number;
  merchantCount: number;
}): number {
  const productReach = cardTopReach(layout.productWidth, productCardHeight(layout.productWidth));
  const merchantReach = cardTopReach(
    layout.merchantWidth,
    merchantCardHeight(layout.merchantWidth),
  );
  const tops = [
    ...Array.from({ length: Math.min(HERO_PRODUCT_CARDS, layout.productCount) }, (_, index) => {
      return (
        productSpot(index, layout.width, layout.height).y - layout.productWidth / 2 - productReach
      );
    }),
    ...Array.from({ length: Math.min(HERO_MERCHANT_CARDS, layout.merchantCount) }, (_, index) => {
      const spot = circularSpot(index, true, layout.width, layout.height);
      return spot ? [spot.y - layout.merchantWidth / 2 - merchantReach] : [];
    }).flat(),
  ];
  return tops.length === 0 ? 0 : Math.max(0, CARD_TOP_MARGIN - Math.min(...tops));
}
