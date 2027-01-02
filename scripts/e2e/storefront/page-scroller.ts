import type { Page } from '@playwright/test';

/**
 * The storefront's page region is ONE scroller inside a fixed frame (the window
 * itself never scrolls), so `window.scrollTo` and `document.documentElement.scroll*`
 * say nothing about where the page is. These read and move the real scroller.
 */

/**
 * Scroll the page region to `to` px, or to its end.
 *
 * `scrollTop`, not `scrollTo`: react-native-web replaces the element's `scrollTo`
 * with its own `{ x, y }` signature.
 */
export async function scrollPage(page: Page, to: number | 'end'): Promise<void> {
  await page.getByTestId('storefront-scroller').evaluate((area, target) => {
    const scroller = [area, ...area.querySelectorAll('*')].find((element) =>
      /auto|scroll/.test(getComputedStyle(element).overflowY),
    );
    if (scroller) scroller.scrollTop = target === 'end' ? scroller.scrollHeight : target;
  }, to);
  await page.waitForTimeout(80);
}

/** Where the page region is, and where the bars docked under it are. */
export async function pageScrollerState(page: Page) {
  const area = page.getByTestId('storefront-scroller');
  if ((await area.count()) === 0) return null;
  return area.evaluate((root) => {
    const scroller = [root, ...root.querySelectorAll('*')].find((element) =>
      /auto|scroll/.test(getComputedStyle(element).overflowY),
    );
    if (!scroller) return null;
    const box = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return rect.height > 0 ? { top: rect.top, bottom: rect.bottom } : null;
    };
    const rect = scroller.getBoundingClientRect();
    return {
      top: rect.top,
      bottom: rect.bottom,
      scrollTop: scroller.scrollTop,
      max: scroller.scrollHeight - scroller.clientHeight,
      composer: box('[data-testid="shopping-composer-footer"]'),
      tabBar: box('[data-testid="storefront-bottom-bar"]'),
      documentScrolls: document.documentElement.scrollHeight > window.innerHeight + 1,
      height: window.innerHeight,
    };
  });
}
