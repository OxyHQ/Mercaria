/**
 * The storefront's navigation model: the desktop rail and the phone's bottom bar
 * are built from the same table, and "Sell" has to be in both.
 */
import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, isNavItemActive, type NavItem } from '../../components/shell/nav-items';
import { LOCALES, messages } from './locale-fixtures';

type AvailableItem = Extract<NavItem, { available: true }>;

const sell = NAV_ITEMS.find((item): item is AvailableItem => item.key === 'sell' && item.available);

describe('the Sell destination', () => {
  it('is a navigable destination that points at /sell', () => {
    expect(sell).toBeDefined();
    expect(sell?.href).toBe('/sell');
  });

  it('is in the phone bar as well as the desktop rail (neither is desktop-only)', () => {
    expect(sell?.desktopOnly).toBeUndefined();
  });

  it('keeps the phone bar to six tabs with the account tab, so it does not crowd', () => {
    const phone = NAV_ITEMS.filter((item) => item.available && !item.desktopOnly);
    // The bar adds one trailing account tab of its own.
    expect(phone.length + 1).toBeLessThanOrEqual(6);
  });

  it('is active on /sell and its steps, and not on /sellers pages', () => {
    if (!sell) throw new Error('no sell item');
    expect(isNavItemActive(sell, '/sell')).toBe(true);
    expect(isNavItemActive(sell, '/sell/draft-1')).toBe(true);
    expect(isNavItemActive(sell, '/sell/tax')).toBe(true);
    expect(isNavItemActive(sell, '/sellers/abc')).toBe(false);
    expect(isNavItemActive(sell, '/')).toBe(false);
  });

  it('has a label in every locale the storefront ships', () => {
    const key = sell?.labelKey ?? '';
    expect(key).toBe('nav.sell');
    expect(LOCALES).toHaveLength(12);
    for (const locale of LOCALES) {
      const label = messages(locale).nav?.sell;
      expect(label, locale).toBeTypeOf('string');
      expect((label as string).trim().length, locale).toBeGreaterThan(0);
    }
    // A copied English label is a missing translation wearing a string's type.
    for (const locale of LOCALES.filter((locale) => locale !== 'en')) {
      expect(messages(locale).nav?.sell, locale).not.toBe(messages('en').nav?.sell);
    }
  });
});
