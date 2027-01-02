/**
 * The home hero's cards must stay inside the collage at every viewport the
 * desktop hero is drawn at, AT THE TOP OF THEIR MOTION — not only at rest.
 *
 * Two regressions are held here. At 1920px the highest card's resting top edge was
 * above the collage. And after that was fixed, a card that fit at rest was still
 * cut off at the top at 1024x1366 (and more so the wider and taller the card, a
 * "Sold out" label makes it taller) while it turned out of view: a perspective
 * magnifies whatever comes toward the viewer, and the top edge sits a long lever
 * above the card's vanishing point.
 */
import { describe, expect, it } from 'vitest';
import {
  CARD_HOVER_SCALE,
  CARD_PERSPECTIVE,
  CARD_TILT_DEGREES,
  CARD_TOP_MARGIN,
  CARD_TURN_DEGREES,
  cardTopReach,
  circularSpot,
  collageTopClearance,
  merchantCardHeight,
  merchantCardWidth,
  productCardHeight,
  productCardWidth,
  productSpot,
} from '../hero-layout';

/** The storefront's navigation rail and the frame around the page, in px. */
const CHROME = 64 + 16;
const DESKTOP_FROM = 976;

const VIEWPORTS = [976, 1024, 1280, 1440, 1600, 1920, 2560, 3840];
/** Window heights: a short laptop to a tall monitor. */
const HEIGHTS = [600, 768, 900, 1080, 1366, 1440];

function layoutFor(input: {
  viewport: number;
  windowHeight: number;
  products: number;
  merchants: number;
}) {
  const stage = input.viewport - CHROME;
  const baseHeight = Math.min(input.windowHeight * 0.4, 400);
  const productWidth = productCardWidth({ viewport: input.viewport, stage, desktop: true });
  const merchantWidth = merchantCardWidth(input.viewport);
  const clearance = collageTopClearance({
    width: stage,
    height: baseHeight,
    productWidth,
    merchantWidth,
    productCount: input.products,
    merchantCount: input.merchants,
  });
  return { stage, baseHeight, productWidth, merchantWidth, clearance };
}

/**
 * The highest point (px below the collage top) any card's drawn edge reaches,
 * motion included: each card's RESTING top edge minus the most its motion lifts it.
 */
function highestDrawnTop(input: Parameters<typeof layoutFor>[0]) {
  const { stage, baseHeight, productWidth, merchantWidth, clearance } = layoutFor(input);
  const productReach = cardTopReach(productWidth, productCardHeight(productWidth));
  const merchantReach = cardTopReach(merchantWidth, merchantCardHeight(merchantWidth));
  const tops = [
    ...Array.from(
      { length: Math.min(4, input.products) },
      (_, index) =>
        productSpot(index, stage, baseHeight).y + clearance - productWidth / 2 - productReach,
    ),
    ...Array.from({ length: Math.min(4, input.merchants) }, (_, index) => {
      const spot = circularSpot(index, true, stage, baseHeight);
      return spot ? [spot.y + clearance - merchantWidth / 2 - merchantReach] : [];
    }).flat(),
  ];
  return { top: Math.min(...tops), clearance };
}

/**
 * The same motion computed point by point, independently of `cardTopReach`'s
 * closed form: `HeroCard`'s transform list applied to the card's top corners
 * (scale, tilt about X, turn about Y — all about the card's centre — then the lift
 * of half its width, then the perspective divide about that centre), over the
 * whole range of turn, tilt, hover and float. Returns the highest the top edge is
 * ever DRAWN above where it rests.
 */
function drawnReach(width: number, height: number): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const restsAt = height / 2 + width / 2;
  let reach = 0;
  for (const scale of [1, CARD_HOVER_SCALE]) {
    for (
      let turn = -CARD_TURN_DEGREES - CARD_TILT_DEGREES;
      turn <= CARD_TURN_DEGREES + CARD_TILT_DEGREES;
      turn += 1.5
    ) {
      for (let tilt = -CARD_TILT_DEGREES; tilt <= CARD_TILT_DEGREES; tilt += 1.5) {
        for (const float of [0, width * 0.05]) {
          for (const x of [-width / 2, width / 2]) {
            // Scale, then tilt about X (the top edge is at y = -height / 2).
            const y0 = (-height / 2) * scale;
            const x0 = x * scale;
            const y1 = y0 * Math.cos(rad(tilt));
            const z1 = y0 * Math.sin(rad(tilt));
            // Turn about Y.
            const z2 = -x0 * Math.sin(rad(turn)) + z1 * Math.cos(rad(turn));
            // Lift, then the perspective divide about the centre.
            const y3 = y1 - width / 2 + float;
            const drawn = y3 / (1 - z2 / CARD_PERSPECTIVE);
            reach = Math.max(reach, -drawn - restsAt);
          }
        }
      }
    }
  }
  return reach;
}

describe('hero card geometry', () => {
  it('keeps every card clear of the collage top at the top of its motion, at every desktop viewport and window height', () => {
    for (const viewport of VIEWPORTS) {
      for (const windowHeight of HEIGHTS) {
        const { top } = highestDrawnTop({ viewport, windowHeight, products: 6, merchants: 4 });
        expect(top, `${viewport}x${windowHeight}`).toBeGreaterThanOrEqual(CARD_TOP_MARGIN - 1e-9);
      }
    }
  });

  it('has room for the reach the motion really has (1024x1366 was cut off at the top)', () => {
    // 1024px wide, 1366px tall: a 140px card with a two-line title, a price and a
    // "Sold out" label. Measured in Chromium while it turned out: 18.3px above
    // where it rests, against the 12px the collage used to leave.
    const reach = cardTopReach(140, productCardHeight(140));
    expect(reach).toBeGreaterThan(12);
    expect(reach).toBeCloseTo(18.1, 0);
    const { top, clearance } = highestDrawnTop({
      viewport: 1024,
      windowHeight: 1366,
      products: 6,
      merchants: 4,
    });
    expect(clearance).toBeGreaterThan(0);
    expect(top).toBeCloseTo(CARD_TOP_MARGIN, 6);
  });

  it('is an upper bound of the motion computed point by point, and a tight one', () => {
    for (const width of [140, 172.8, 230.4, 240]) {
      for (const height of [width + 60, productCardHeight(width)]) {
        const bound = cardTopReach(width, height);
        const actual = drawnReach(width, height);
        expect(actual, `${width}x${height}`).toBeLessThanOrEqual(bound + 1e-6);
        expect(actual, `${width}x${height}`).toBeGreaterThan(bound * 0.9);
      }
    }
    for (const width of [90, 130, 180]) {
      const actual = drawnReach(width, merchantCardHeight(width));
      expect(actual).toBeLessThanOrEqual(cardTopReach(width, merchantCardHeight(width)) + 1e-6);
    }
  });

  it('reaches further for a taller card, so a label under the price makes room', () => {
    expect(cardTopReach(140, 300)).toBeGreaterThan(cardTopReach(140, 240));
    expect(cardTopReach(200, 300)).toBeGreaterThan(cardTopReach(140, 300));
    expect(cardTopReach(140, 0)).toBeGreaterThanOrEqual(0);
  });

  it('makes room where a wide window would have cut the highest card off (1920x1080 did)', () => {
    const wide = highestDrawnTop({ viewport: 1920, windowHeight: 1080, products: 6, merchants: 4 });
    expect(wide.clearance).toBeGreaterThan(0);
    // The extra height is the overflow and nothing more: a card is never pushed
    // further than it has to be.
    expect(wide.top).toBeCloseTo(CARD_TOP_MARGIN, 6);
  });

  it('pushes the cards down by exactly the shortfall and no further, so the hero does not grow for nothing', () => {
    for (const viewport of VIEWPORTS) {
      for (const windowHeight of HEIGHTS) {
        const { stage, baseHeight, productWidth, merchantWidth, clearance } = layoutFor({
          viewport,
          windowHeight,
          products: 6,
          merchants: 4,
        });
        const restingTops = [
          ...[0, 1, 2, 3].map(
            (index) =>
              productSpot(index, stage, baseHeight).y -
              productWidth / 2 -
              cardTopReach(productWidth, productCardHeight(productWidth)),
          ),
          ...[0, 1, 2, 3].flatMap((index) => {
            const spot = circularSpot(index, true, stage, baseHeight);
            return spot
              ? [
                  spot.y -
                    merchantWidth / 2 -
                    cardTopReach(merchantWidth, merchantCardHeight(merchantWidth)),
                ]
              : [];
          }),
        ];
        const shortfall = Math.max(0, CARD_TOP_MARGIN - Math.min(...restingTops));
        expect(clearance, `${viewport}x${windowHeight}`).toBeCloseTo(shortfall, 9);
      }
    }
  });

  it('adds nothing when there are no cards to place', () => {
    expect(
      collageTopClearance({
        width: 1000,
        height: 400,
        productWidth: 240,
        merchantWidth: 180,
        productCount: 0,
        merchantCount: 0,
      }),
    ).toBe(0);
  });

  it('keeps a product title room for two lines at the narrowest desktop viewport', () => {
    expect(productCardWidth({ viewport: DESKTOP_FROM, stage: 900, desktop: true })).toBe(140);
    expect(productCardWidth({ viewport: 3840, stage: 3700, desktop: true })).toBe(240);
  });
});
