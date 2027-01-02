import { describe, expect, it } from 'vitest';
import { isShoppingPath } from '../shopping-paths';

describe('isShoppingPath', () => {
  it('carries the composer on browsing and product surfaces', () => {
    for (const path of [
      '/',
      '/explore',
      '/search',
      '/deals',
      '/categories/shirts',
      '/curations/gifts',
      '/brands/acme',
      '/families/iphone',
      '/merchants/acme',
      '/stores/the-oxy-store',
      '/products/123',
      '/p/warhammer-chaosbane-d547c3f894',
      '/3d/game-assets',
    ]) {
      expect(isShoppingPath(path), path).toBe(true);
    }
  });

  it('does not carry it on account, cart, checkout, selling or legal screens', () => {
    for (const path of [
      '/cart',
      '/checkout',
      '/checkout/return',
      '/orders',
      '/orders/42',
      '/profile',
      '/settings/general',
      '/sell',
      '/sell/draft-1',
      '/terms/buyers',
      '/supervised-shopping',
    ]) {
      expect(isShoppingPath(path), path).toBe(false);
    }
  });

  it('matches whole segments only', () => {
    expect(isShoppingPath('/productsandmore')).toBe(false);
    expect(isShoppingPath('/pricing')).toBe(false);
  });
});
