/**
 * The legal ruling on scraped storefronts, as the client ships it:
 *
 *  - a "Remove my store" contact, `legal@oxy.so`, in the footer and on the
 *    merchant page, TRANSLATED in every locale the storefront ships (no partial
 *    translations: a key present in English and copied verbatim into another
 *    bundle is not a translation);
 *  - the "no authorized photo" copy in every locale `@mercaria/ui` ships;
 *  - the paid-link disclosure on an offer's outbound anchor.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STORE_REMOVAL_EMAIL, storeRemovalHref } from '../legal-contact';
import { outboundAnchor } from '../outbound-link';

const HERE = dirname(fileURLToPath(import.meta.url));
const FRONTEND_LOCALES = join(HERE, '..', 'i18n', 'locales');
const UI_LOCALES = join(HERE, '..', '..', '..', 'ui', 'src', 'i18n', 'locales');

type Tree = { [key: string]: string | Tree };

function bundles(dir: string): Map<string, Tree> {
  const result = new Map<string, Tree>();
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    result.set(file.replace(/\.json$/u, ''), JSON.parse(readFileSync(join(dir, file), 'utf8')));
  }
  return result;
}

function at(tree: Tree, path: string): string {
  let node: string | Tree = tree;
  for (const part of path.split('.')) {
    if (typeof node === 'string') throw new Error(`${path}: ${part} is beneath a string`);
    const next: string | Tree | undefined = node[part];
    if (next === undefined) throw new Error(`${path} is missing`);
    node = next;
  }
  if (typeof node !== 'string') throw new Error(`${path} is not a string`);
  return node;
}

const frontend = bundles(FRONTEND_LOCALES);
const ui = bundles(UI_LOCALES);

describe('the store-removal contact', () => {
  it('is legal@oxy.so, as a mailto the footer and the merchant page share', () => {
    expect(STORE_REMOVAL_EMAIL).toBe('legal@oxy.so');
    expect(storeRemovalHref()).toBe('mailto:legal@oxy.so');
    expect(storeRemovalHref('Remove my store: Pompeii & Co')).toBe(
      'mailto:legal@oxy.so?subject=Remove%20my%20store%3A%20Pompeii%20%26%20Co',
    );
    expect(storeRemovalHref('   ')).toBe('mailto:legal@oxy.so');
  });

  it('is served before the app mounts too (public/_seo.js)', () => {
    const seo = readFileSync(join(HERE, '..', '..', 'public', '_seo.js'), 'utf8');
    expect(seo).toContain('<a href="mailto:legal@oxy.so">Remove my store</a>');
  });
});

describe('every storefront locale translates the store-removal copy', () => {
  const KEYS = [
    'shell.footer.links.removeStore',
    'merchants.removeStore.title',
    'merchants.removeStore.body',
    'merchants.removeStore.action',
    'merchants.removeStore.actionLabel',
    'merchants.removeStore.subject',
  ];

  it('ships the twelve locales the app supports', () => {
    expect([...frontend.keys()].sort()).toEqual(
      ['ar', 'bn', 'ca', 'de', 'en', 'es', 'fr', 'hi', 'ja', 'pt-BR', 'ru', 'zh-Hans'].sort(),
    );
  });

  for (const key of KEYS) {
    it(`${key} exists, is non-blank and is NOT the English sentence in any other locale`, () => {
      const english = at(frontend.get('en') as Tree, key);
      expect(english.trim()).not.toBe('');
      for (const [locale, tree] of frontend) {
        const value = at(tree, key);
        expect(value.trim(), `${locale} ${key}`).not.toBe('');
        if (locale !== 'en') expect(value, `${locale} ${key} is untranslated`).not.toBe(english);
      }
    });
  }

  it('keeps every placeholder the English sentence carries, in every locale', () => {
    const slots = (text: string) => [...text.matchAll(/%\{(\w+)\}/gu)].map((m) => m[1]).sort();
    for (const key of KEYS) {
      const expected = slots(at(frontend.get('en') as Tree, key));
      for (const [locale, tree] of frontend) {
        expect(slots(at(tree, key)), `${locale} ${key}`).toEqual(expected);
      }
    }
  });

  it('names the contact address in the body by placeholder, never hard-coded in a sentence', () => {
    for (const [locale, tree] of frontend) {
      expect(at(tree, 'merchants.removeStore.body'), locale).toContain('%{email}');
      expect(at(tree, 'merchants.removeStore.body'), locale).not.toContain('legal@');
    }
  });
});

describe('every shared-UI locale translates the no-authorized-photo copy', () => {
  for (const key of ['ui.marketplace.noPhoto.label', 'ui.marketplace.noPhoto.detail']) {
    it(`${key} is present and translated in every locale`, () => {
      expect([...ui.keys()].sort()).toEqual([...frontend.keys()].sort());
      const english = at(ui.get('en') as Tree, key);
      for (const [locale, tree] of ui) {
        const value = at(tree, key);
        expect(value.trim(), `${locale} ${key}`).not.toBe('');
        if (locale !== 'en') expect(value, `${locale} ${key} is untranslated`).not.toBe(english);
      }
    });
  }

  it('no longer carries the old "No image" key a scraped product used to show', () => {
    for (const [locale, tree] of ui) {
      const marketplace = (tree.ui as Tree).marketplace as Tree;
      expect(marketplace.noImage, locale).toBeUndefined();
    }
  });
});

describe('an offer link is disclosed as paid on the anchor itself', () => {
  it('opens the Mercaria redirect in a new tab with the server-sent rel, never a merchant URL', () => {
    const anchor = outboundAnchor(
      { redirectPath: '/out/mox_abc.def', rel: 'sponsored nofollow noopener' },
      'https://api.mercaria.co',
    );
    expect(anchor).toEqual({
      href: 'https://api.mercaria.co/out/mox_abc.def',
      target: '_blank',
      rel: 'sponsored nofollow noopener',
    });
    expect(anchor.rel.split(' ')).toEqual(
      expect.arrayContaining(['sponsored', 'nofollow', 'noopener']),
    );
  });

  it('is what the offer row renders, and the row no longer opens the URL by hand', () => {
    const row = readFileSync(
      join(HERE, '..', '..', 'components', 'product', 'OfferRow.tsx'),
      'utf8',
    );
    expect(row).toContain('outboundAnchor(outbound, config.apiUrl)');
    expect(row).toContain('rel={anchor.rel}');
    expect(row).not.toMatch(/Linking\.openURL\(/u);
  });
});
