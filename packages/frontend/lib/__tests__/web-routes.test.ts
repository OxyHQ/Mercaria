/**
 * The Worker answers 404 for any path outside `APP_ROUTES`, so that list has to
 * be exactly the screens under `app/`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { APP_ROUTES, HOME_DESCRIPTION, isAppRoute, isPrivatePath } from '../../public/_seo.js';
import worker from '../../public/_worker.js';
import en from '../i18n/locales/en.json';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../app');

/** The URL pattern of every screen file: groups and `index` removed, `[x]` as `:x`. */
function screenRoutes(directory: string, segments: string[]): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith('+') || entry.name.startsWith('_')) return [];
    const name = entry.name.replace(/\.tsx?$/, '').replace(/^\[(.+)\]$/, ':$1');
    const next = /^\(.+\)$/.test(name) || name === 'index' ? segments : [...segments, name];
    return entry.isDirectory()
      ? screenRoutes(join(directory, entry.name), next)
      : [`/${next.join('/')}`];
  });
}

const SHELL =
  '<!doctype html><html><head><title>Mercaria</title></head><body><div id="root"></div></body></html>';

/** The Worker over an asset binding that answers every path with the shell, as the SPA mode does. */
function get(path: string) {
  return worker.fetch(new Request(`https://mercaria.co${path}`), {
    ASSETS: {
      fetch: async () =>
        new Response(SHELL, { headers: { 'content-type': 'text/html', etag: '"shell"' } }),
    },
  });
}

describe('what the Worker serves', () => {
  it('serves the home page with its head and readable content', async () => {
    const response = await get('/');
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get('x-robots-tag')).toBeNull();
    expect(response.headers.get('etag')).toBeNull();
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html).toContain('<link rel="canonical" href="https://mercaria.co/">');
    const text = /<main[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1]?.replace(/<[^>]*>/g, ' ') ?? '';
    expect(text.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(150);
    const block = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
    const types = JSON.parse(block?.[1] ?? '{}')['@graph'].map(
      (node: { '@type': string }) => node['@type'],
    );
    expect(types).toEqual([
      'Organization',
      ['Organization', 'Brand'],
      'WebSite',
      'SoftwareApplication',
    ]);
  });

  it('names Oxy once and refers to it by @id everywhere else', async () => {
    const html = await (await get('/')).text();
    const block = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
    const [oxy, brand, site, app] = JSON.parse(block?.[1] ?? '{}')['@graph'];
    const oxyRef = { '@id': 'https://oxy.so/#organization' };
    expect(oxy).toEqual({
      '@type': 'Organization',
      ...oxyRef,
      name: 'Oxy',
      legalName: 'Oxy Platforms, Inc.',
      url: 'https://oxy.so/',
    });
    expect(brand['@id']).toBe('https://mercaria.co/#organization');
    expect(brand.parentOrganization).toEqual(oxyRef);
    expect(brand.sameAs).toEqual([
      'https://github.com/OxyHQ/Mercaria',
      'https://oxy.so/apps/mercaria/',
    ]);
    expect(site.publisher).toEqual({ '@id': brand['@id'] });
    expect(app.publisher).toEqual(oxyRef);
    expect(app.brand).toEqual({ '@id': brand['@id'] });
    expect(app.offers).toBeUndefined();
  });

  it('closes the home page with a footer naming Oxy and the legal pages', async () => {
    const html = await (await get('/')).text();
    const footer = /<footer>([\s\S]*?)<\/footer>/.exec(html)?.[1] ?? '';
    expect(footer).toContain('Mercaria is made by <a href="https://oxy.so/">Oxy</a>.');
    for (const href of [
      'https://oxy.so/transparency/legal/privacy/',
      'https://oxy.so/transparency/legal/health-privacy/',
      'https://oxy.so/transparency/legal/terms/',
      // The way out for a store Mercaria lists from public sources.
      'mailto:legal@oxy.so',
      'https://github.com/OxyHQ/Mercaria',
    ]) {
      expect(footer).toContain(`href="${href}"`);
    }
  });

  it('links Oxy and Mention from the served home page as followed anchors, once each', async () => {
    const html = await (await get('/')).text();
    const anchors: string[] = html.match(/<a\b[^>]*>/g) ?? [];
    for (const href of ['https://oxy.so/', 'https://mention.org/']) {
      const matching = anchors.filter((anchor) => anchor.includes(`href="${href}"`));
      expect(matching).toHaveLength(1);
      expect(matching[0]).not.toMatch(/\brel=/);
    }
    expect(html).toContain('<a href="https://mention.org/">Mention</a>');
    expect(html).toContain('<a href="https://oxy.so/">Oxy</a>');
    expect(anchors.join('')).not.toMatch(/nofollow/i);
  });

  it('draws the same ecosystem links in the hydrated footer, unchanged in every locale', () => {
    const footer = readFileSync(join(APP_DIR, '../components/shell/Footer.tsx'), 'utf8');
    expect(footer).toContain("url: 'https://mention.org/'");
    expect(footer).toContain("url: 'https://oxy.so/'");
    const code = footer.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code).not.toMatch(/\brel=|nofollow/i);
    const localesDir = join(APP_DIR, '../lib/i18n/locales');
    const files = readdirSync(localesDir).filter((name) => name.endsWith('.json'));
    expect(files.length).toBeGreaterThanOrEqual(12);
    for (const file of files) {
      const locale = JSON.parse(readFileSync(join(localesDir, file), 'utf8'));
      expect(locale.shell.footer.links.mention, file).toBe('Mention');
    }
  });

  it('answers the same questions before and after the app mounts', async () => {
    const html = await (await get('/')).text();
    // The served paragraphs carry inline links the app's sentences do not.
    const unlinked = html.replace(/<\/?a\b[^>]*>/g, '');
    const sections = Object.values(en.home.about);
    expect(sections.length).toBeGreaterThanOrEqual(8);
    for (const { question, answer } of sections) {
      expect(html).toContain(`<h2>${question}</h2>`);
      expect(unlinked).toContain(answer);
    }
    expect(html.match(/<h2>/g)).toHaveLength(sections.length);
    expect(html).toContain(`<title>${en.home.title}</title>`);
    const body = /<div id="seo-home"[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
    expect(body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').length).toBeGreaterThanOrEqual(3000);
  });

  it('heads the home page the same way before and after the app mounts', async () => {
    const html = await (await get('/')).text();
    expect(html).toContain(`<h1>Mercaria${en.home.headingSuffix}</h1>`);
  });

  // react-native-web draws `accessibilityRole="header"` with no level as `<h1>`,
  // so every heading the home page draws has to say which one it is, and only
  // the hero wordmark may be the first.
  it('draws one level-1 heading on the home page', () => {
    const drawn = [
      '../ui/src/components/marketplace/SectionHeader.tsx',
      '../ui/src/components/marketplace/CategoryTileGrid.tsx',
      'components/ui/mercaria-wordmark.tsx',
      'components/shell/AboutMercaria.tsx',
    ].map((file) => readFileSync(join(APP_DIR, '..', file), 'utf8'));
    for (const source of drawn) {
      const headings = source.match(/(?:accessibilityRole="header"|role="heading")/g) ?? [];
      expect(headings.length).toBeGreaterThan(0);
      expect(source.match(/aria-level=/g)).toHaveLength(headings.length);
    }
    expect(drawn.join('').match(/aria-level=\{1\}/g)).toHaveLength(1);
    expect(drawn[0]).toContain('level = 2,');
    const hero = readFileSync(join(APP_DIR, '../components/shell/HeroSearch.tsx'), 'utf8');
    expect(hero.match(/<MercariaWordmark\b/g)).toHaveLength(1);
  });

  it('answers 404 with the shell for a path no screen claims', async () => {
    const response = await get('/nope');
    expect(response.status).toBe(404);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expect(await response.text()).toBe(SHELL);
  });

  it('answers 404 as plain text for a missing file', async () => {
    const response = await get('/llms-full.txt');
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('Not Found');
  });

  it('serves an app screen unchanged, and a private one noindex', async () => {
    const product = await get('/p/some-product');
    expect(product.status).toBe(200);
    expect(product.headers.get('x-robots-tag')).toBeNull();
    expect(await product.text()).toBe(SHELL);
    const cart = await get('/cart');
    expect(cart.status).toBe(200);
    expect(cart.headers.get('x-robots-tag')).toBe('noindex');
  });

  it('describes the home page the same way before and after the app mounts', () => {
    const screen = readFileSync(join(APP_DIR, '(app)', 'index.tsx'), 'utf8');
    expect(screen).toContain(HOME_DESCRIPTION);
  });
});

describe('the Worker route table', () => {
  it('lists exactly the screens under app/', () => {
    expect([...APP_ROUTES].sort()).toEqual(screenRoutes(APP_DIR, []).sort());
  });

  it('matches app addresses and nothing else', () => {
    for (const path of ['/', '/cart', '/cart/', '/p/some-product', '/categories/a/s/new']) {
      expect(isAppRoute(path), path).toBe(true);
    }
    for (const path of ['/nope', '/p', '/p/a/b', '/settings/nope', '/_sitemap', '//cart']) {
      expect(isAppRoute(path), path).toBe(false);
    }
  });

  it('tells a private screen from a public one that shares its prefix', () => {
    expect(isPrivatePath('/sell/draft-1')).toBe(true);
    expect(isPrivatePath('/sellers/someone')).toBe(false);
    expect(isPrivatePath('/')).toBe(false);
  });
});
