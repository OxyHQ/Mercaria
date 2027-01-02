import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { pageScrollerState, scrollPage } from './page-scroller';

/**
 * The composer and the phone's tab bar must never sit over content, at ANY scroll
 * position (not only at the end of the page): they are docked below the page's one
 * scroller, so the scroller's box ends where they begin.
 *
 * Measured in the browser, at the four widths the storefront is checked at, on a
 * long product page, at every step of a scroll from the top to the bottom.
 */

const VIEWPORTS = [
  { width: 360, height: 780 },
  { width: 768, height: 1024 },
  { width: 1024, height: 1366 },
  { width: 1280, height: 800 },
] as const;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('i18n-storage', JSON.stringify({ state: { locale: 'en' }, version: 0 }));
    localStorage.setItem(
      'mercaria.bloom.theme',
      JSON.stringify({ mode: 'light', colorPreset: 'mono' }),
    );
  });
});

async function firstProductId(request: APIRequestContext): Promise<string> {
  const feed = await (await request.get('http://localhost:4160/feed')).json();
  const product = feed.data.sections
    .filter((section: { kind: string }) => section.kind === 'products')
    .flatMap((section: { products: { id: string }[] }) => section.products)[0];
  expect(product, 'Requires the documented local storefront seed').toBeTruthy();
  return product.id;
}

/** A heading's text with the invisible bidi isolates around an interpolated query removed. */
async function headingText(locator: Locator): Promise<string> {
  return ((await locator.first().textContent()) ?? '').replace(/[\u2066-\u2069]/g, '');
}

/** The page has laid its content out: a long page scrolls, and the scroller is there. */
async function expectLongPage(page: Page) {
  await expect(page.getByTestId('storefront-scroller')).toBeVisible();
  await expect
    .poll(async () => (await pageScrollerState(page))?.max ?? 0, { timeout: 20_000 })
    .toBeGreaterThan(200);
}

for (const viewport of VIEWPORTS) {
  test(`${viewport.width}x${viewport.height}: the bars are docked under the scroller at every scroll position`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto(`/products/${await firstProductId(request)}`);
    await expectLongPage(page);
    await expect(page.locator('[data-testid="shopping-composer-footer"]')).toBeVisible();

    const start = await pageScrollerState(page);
    expect(start, 'the page has a scroller').not.toBeNull();
    // The window itself never scrolls: a scrolling document is what slid under the bars.
    expect(start?.documentScrolls).toBe(false);

    const steps = 12;
    for (let step = 0; step <= steps; step++) {
      const state = await pageScrollerState(page);
      if (!state) throw new Error('scroller missing');
      const target = Math.round((Math.max(0, state.max) * step) / steps);
      await scrollPage(page, target);
      const at = await pageScrollerState(page);
      if (!at?.composer) throw new Error('composer missing');
      const label = `scroll ${target}/${state.max}`;
      // The scroll happened: a check made while parked at the top proves nothing.
      expect(at.scrollTop, label).toBeCloseTo(target, 0);
      // Nothing of the scroller is under the composer...
      expect(at.bottom, label).toBeLessThanOrEqual(at.composer.top + 0.5);
      // ...nor under the tab bar (phones and tablets), which is below the composer.
      if (at.tabBar) {
        expect(at.composer.bottom, label).toBeLessThanOrEqual(at.tabBar.top + 0.5);
        expect(at.bottom, label).toBeLessThanOrEqual(at.tabBar.top + 0.5);
      }
      // Both bars are on screen, entirely.
      expect(at.composer.bottom, label).toBeLessThanOrEqual(at.height + 0.5);
      expect(at.documentScrolls, label).toBe(false);
    }
  });

  test(`${viewport.width}x${viewport.height}: the last line of the page is reachable above the bars`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto(`/products/${await firstProductId(request)}`);
    await expectLongPage(page);
    await expect(page.locator('[data-testid="shopping-composer-footer"]')).toBeVisible();
    // The page keeps growing while its sections load: keep going to the end until
    // the scroller is at its own end.
    await expect
      .poll(async () => {
        await scrollPage(page, 'end');
        const at = await pageScrollerState(page);
        return at ? Math.abs(at.scrollTop - at.max) < 1 : false;
      })
      .toBe(true);
    const end = await pageScrollerState(page);
    expect(end?.bottom).toBeLessThanOrEqual((end?.composer?.top ?? 0) + 0.5);
  });
}

test('going back lands where the person left, and a new page starts at the top', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expectLongPage(page);

  // A product link far enough down that reaching it scrolls the page.
  const link = page.locator('a[href*="/products/"]').last();
  await link.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const left = (await pageScrollerState(page))?.scrollTop ?? 0;
  expect(left).toBeGreaterThan(200);

  await link.click();
  await expect(page).toHaveURL(/\/products\//);
  // A page never seen starts at the top, not where the last page was.
  await expect.poll(async () => (await pageScrollerState(page))?.scrollTop).toBe(0);

  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(async () => (await pageScrollerState(page))?.scrollTop).toBeCloseTo(left, 0);
});

test('a keyboard user tabbing down the page is never left under a bar', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(`/products/${await firstProductId(request)}`);
  await expect(page.locator('[data-testid="shopping-composer-footer"]')).toBeVisible();
  for (let tab = 0; tab < 40; tab++) {
    await page.keyboard.press('Tab');
    const focus = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element || element === document.body) return null;
      const rect = element.getBoundingClientRect();
      const bars = [
        document.querySelector('[data-testid="shopping-composer-footer"]'),
        document.querySelector('[data-testid="storefront-bottom-bar"]'),
      ]
        .filter((bar): bar is Element => bar !== null)
        .map((bar) => bar.getBoundingClientRect());
      const inBar = [
        document.querySelector('[data-testid="shopping-composer-footer"]'),
        document.querySelector('[data-testid="storefront-bottom-bar"]'),
      ].some((bar) => bar?.contains(element));
      return {
        inBar,
        overlaps: bars.some(
          (bar) => rect.height > 0 && rect.bottom > bar.top + 1 && rect.top < bar.bottom - 1,
        ),
      };
    });
    if (focus && !focus.inBar) expect(focus.overlaps, `tab ${tab}`).toBe(false);
  }
});

test('no composer is docked on screens that are not shopping, and the tab bar still is', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/cart');
  await expect(page.getByTestId('storefront-scroller')).toBeVisible();
  await expect(page.locator('[data-testid="storefront-bottom-bar"]')).toBeVisible();
  await expect(page.locator('[data-testid="shopping-composer-footer"]')).toHaveCount(0);
  const state = await pageScrollerState(page);
  expect(state?.tabBar).not.toBeNull();
  expect(state?.bottom).toBeLessThanOrEqual((state?.tabBar?.top ?? 0) + 0.5);
});

/**
 * The hero's cards, measured while they turn out of view and while the pointer
 * tilts them: none may be drawn above the top of the page region that clips them.
 * Cards that have faded out (opacity under 0.3) are not "shown" and are skipped.
 */
for (const viewport of [
  { width: 1024, height: 1366 },
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
] as const) {
  test(`${viewport.width}x${viewport.height}: no hero card is clipped at the top while it moves`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByTestId('home-hero')).toBeVisible();
    await expect(page.getByTestId('hero-card-0')).toBeVisible();
    await page.mouse.move(viewport.width - 5, 5);
    const worst = await page.evaluate(async () => {
      const hero = document.querySelector('[data-testid="home-hero"]');
      const area = document.querySelector('[data-testid="storefront-scroller"]');
      if (!hero || !area) return { gap: -Infinity, shown: 0 };
      const clip = area.getBoundingClientRect().top;
      let gap = Infinity;
      let shown = 0;
      const until = performance.now() + 15_000;
      await new Promise<void>((resolve) => {
        const sample = () => {
          for (const card of hero.querySelectorAll('[data-testid^="hero-card-"]')) {
            if (Number(getComputedStyle(card).opacity) < 0.3) continue;
            shown++;
            gap = Math.min(gap, card.getBoundingClientRect().top - clip);
          }
          if (performance.now() < until) requestAnimationFrame(sample);
          else resolve();
        };
        sample();
      });
      return { gap, shown };
    });
    expect(worst.shown).toBeGreaterThan(0);
    expect(worst.gap).toBeGreaterThanOrEqual(0);
  });
}

const OUTCOME = /^(Results for|No results for|We couldn’t search for) “(.+)”$/;

test('a search that has answered says so: results, none, or an error, never "Searching" forever', async ({
  page,
}) => {
  const heading = page.getByRole('heading').filter({ hasText: /iphone/i });

  // Direct load.
  await page.goto('/search?q=iphone');
  await expect.poll(() => headingText(heading), { timeout: 30_000 }).toMatch(OUTCOME);
  expect(await headingText(heading)).toContain('“iphone”');
  await expect(page.getByText(/Searching for/)).toHaveCount(0);

  // From the home search.
  await page.goto('/');
  const composer = page.locator('[data-testid="shopping-composer"]:visible');
  await composer.getByRole('textbox').fill('iphone');
  await composer.getByRole('button').last().click();
  await expect(page).toHaveURL(/\/search\?q=iphone$/);
  await expect.poll(() => headingText(heading), { timeout: 30_000 }).toMatch(OUTCOME);
  await expect(page.getByText(/Searching for/)).toHaveCount(0);
});

test("a second search from the composer replaces the first one's heading and results", async ({
  page,
}) => {
  await page.goto('/search?q=iphone');
  const composer = page.locator('[data-testid="shopping-composer"]:visible');
  await composer.getByRole('textbox').fill('qzxwvutsrqponm');
  await composer.getByRole('button').last().click();
  await expect(page).toHaveURL(/q=qzxwvutsrqponm$/);
  const heading = page.getByRole('heading').filter({ hasText: /qzxwvutsrqponm/ });
  await expect.poll(() => headingText(heading), { timeout: 30_000 }).toMatch(OUTCOME);
  expect(await headingText(heading)).toContain('“qzxwvutsrqponm”');
  await expect(page.getByText('THE POMPEII LOGO IPHONE CASE')).toHaveCount(0);
});

test('a search with nothing behind it settles on "No results"', async ({ page }) => {
  await page.goto('/search?q=qzxwvutsrqponm');
  const heading = page.getByRole('heading').filter({ hasText: /qzxwvutsrqponm/ });
  await expect
    .poll(() => headingText(heading), { timeout: 30_000 })
    .toMatch(/^(No results for|We couldn’t search for) “qzxwvutsrqponm”$/);
});

test('an error from the search endpoint settles on an error heading', async ({ page }) => {
  await page.route(
    (url) => url.port === '4160' && url.pathname === '/search',
    (route) => route.fulfill({ status: 500, body: '{}' }),
  );
  await page.goto('/search?q=iphone');
  const heading = page.getByRole('heading').filter({ hasText: /iphone/ });
  await expect
    .poll(() => headingText(heading), { timeout: 30_000 })
    .toBe('We couldn’t search for “iphone”');
});

test('the page scrolls from the keyboard as soon as it opens, and from a wheel over the rail', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/terms/buyers');
  await expect(page.getByTestId('storefront-scroller')).toBeVisible();
  await expect
    .poll(async () => (await pageScrollerState(page))?.max ?? 0, { timeout: 20_000 })
    .toBeGreaterThan(400);
  // The window does not scroll, so a browser's paging keys need the scroller to
  // have focus: nobody has clicked anything yet.
  await page.keyboard.press('PageDown');
  await expect.poll(async () => (await pageScrollerState(page))?.scrollTop).toBeGreaterThan(200);
  // End goes to the end of the page as it is when pressed; the page may still be
  // growing, so press again until the scroller is at its own end.
  await expect
    .poll(async () => {
      await page.keyboard.press('End');
      await page.waitForTimeout(150);
      const state = await pageScrollerState(page);
      return state ? Math.abs(state.scrollTop - state.max) < 2 : false;
    })
    .toBe(true);
  await expect
    .poll(async () => {
      await page.keyboard.press('Home');
      await page.waitForTimeout(150);
      return (await pageScrollerState(page))?.scrollTop;
    })
    .toBe(0);

  // Over the navigation rail (outside the scroller), the page still takes the wheel.
  await page.mouse.move(30, 400);
  await page.mouse.wheel(0, 300);
  await expect.poll(async () => (await pageScrollerState(page))?.scrollTop).toBeGreaterThan(100);
});
