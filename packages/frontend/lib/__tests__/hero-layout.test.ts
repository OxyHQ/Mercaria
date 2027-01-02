/**
 * The home hero's cards must stay inside the collage that clips them, at every
 * viewport the desktop hero is drawn at (it is a regression that only showed at
 * 1920px: the highest card's top edge was cut off).
 */
import { describe, expect, it } from 'vitest';
import {
  CARD_TOP_MARGIN,
  circularSpot,
  collageTopClearance,
  merchantCardWidth,
  productCardWidth,
  productSpot,
} from '../hero-layout';

/** The storefront's navigation rail and the frame around the page, in px. */
const CHROME = 64 + 16;
const DESKTOP_FROM = 976;

const VIEWPORTS = [976, 1024, 1280, 1440, 1600, 1920, 2560, 3840];
/** Window heights: a short laptop to a tall monitor. */
const HEIGHTS = [600, 768, 900, 1080, 1440];

function highestCardTop(input: {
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
  const tops = [
    ...Array.from(
      { length: Math.min(4, input.products) },
      (_, index) => productSpot(index, stage, baseHeight).y + clearance - productWidth / 2,
    ),
    ...Array.from({ length: Math.min(4, input.merchants) }, (_, index) => {
      const spot = circularSpot(index, true, stage, baseHeight);
      return spot ? [spot.y + clearance - merchantWidth / 2] : [];
    }).flat(),
  ];
  return { top: Math.min(...tops), clearance };
}

describe('hero card geometry', () => {
  it('keeps every card clear of the collage top at every desktop viewport and window height', () => {
    for (const viewport of VIEWPORTS) {
      for (const windowHeight of HEIGHTS) {
        const { top } = highestCardTop({ viewport, windowHeight, products: 6, merchants: 4 });
        expect(top, `${viewport}x${windowHeight}`).toBeGreaterThanOrEqual(CARD_TOP_MARGIN - 1e-9);
      }
    }
  });

  it('needs no extra room where the cards already fit, so the hero does not grow for nothing', () => {
    const fits = highestCardTop({ viewport: 1024, windowHeight: 1000, products: 6, merchants: 4 });
    expect(fits.clearance).toBe(0);
  });

  it('makes room where a wide window would have cut the highest card off (1920x1080 did)', () => {
    const wide = highestCardTop({ viewport: 1920, windowHeight: 1080, products: 6, merchants: 4 });
    expect(wide.clearance).toBeGreaterThan(0);
    // The extra height is the overflow and nothing more: a card is never pushed
    // further than it has to be.
    expect(wide.top).toBeCloseTo(CARD_TOP_MARGIN, 6);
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
