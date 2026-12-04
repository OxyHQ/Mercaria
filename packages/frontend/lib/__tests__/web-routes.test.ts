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
    expect(types).toEqual(['Organization', 'WebSite', 'SoftwareApplication']);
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
