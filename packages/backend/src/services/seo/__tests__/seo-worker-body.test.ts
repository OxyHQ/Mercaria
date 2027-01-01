/**
 * The storefront Worker's body rendering and failure behaviour (SEO M2).
 *
 * Runs the Worker's own `fetch` over stubbed `fetch`, `caches` and `ASSETS`, so
 * nothing is mocked inside it. The claims:
 *
 *  1. A catalog page carries its server-rendered BODY in the HTML a
 *     no-JavaScript reader receives — an `<h1>`, links, the offer table — and
 *     an empty `#root` is never the answer for one.
 *  2. The API being switched off (404) serves the storefront exactly as before;
 *     the API being BROKEN (5xx, timeout) serves the last good copy of the same
 *     page or a 503 with `Retry-After` — never a 200 empty shell.
 *  3. A failed sitemap fetch serves the last known good sitemap.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { injectSeoBody, isCatalogPath } from '../../../../../frontend/public/_worker.js';
import { composeDocument } from '../document.js';
import { renderSeoHead } from '../head.js';
import type { SeoIndexability, SeoVisibleFacts } from '@mercaria/shared-types';

const ORIGIN = 'https://mercaria.co';
const API = 'https://api.mercaria.co';
const SHELL =
  '<!DOCTYPE html><html lang="en"><head><title>Mercaria</title></head>' +
  '<body><div id="root"></div></body></html>';
const INDEXABLE: SeoIndexability = { outcome: 'indexable' };

function productDocument() {
  const facts: SeoVisibleFacts = {
    title: 'iPhone 16 Pro',
    entityName: 'iPhone 16 Pro',
    description: 'The 2026 flagship, in titanium, with the best camera Apple has shipped.',
    imageUrls: ['https://cdn.example/a.jpg'],
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'iPhone 16 Pro', path: '/p/iphone-16-pro' },
    ],
    gtins: [],
    offers: [
      {
        offerId: 'o1',
        checkout: { kind: 'mercaria', url: '/p/iphone-16-pro?variant=cv-1' },
        price: { known: true, amount: 129_900, currency: 'EUR' },
        availability: { known: true, schema: 'https://schema.org/InStock' },
        sellerName: 'Acme <script>alert(1)</script>',
        conditionKey: 'new',
      },
    ],
    variantNames: [],
  };
  return composeDocument({
    routeId: 'canonical_product',
    facts,
    canonicalUrl: `${ORIGIN}/p/iphone-16-pro`,
    origin: ORIGIN,
    indexability: INDEXABLE,
  });
}

function apiJson(data: unknown): Response {
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function documentPayload() {
  const document = productDocument();
  return {
    outcome: 'document',
    document,
    head: renderSeoHead(document),
    body: document.bodyHtml,
  };
}

function navigation(path: string): Request {
  return new Request(`${ORIGIN}${path}`, { headers: { accept: 'text/html' } });
}

/** A `caches.default` stand-in keyed by URL. */
function memoryCache() {
  const store = new Map<string, Response>();
  return {
    store,
    default: {
      match: async (request: Request) => store.get(request.url)?.clone(),
      put: async (request: Request, response: Response) => {
        store.set(request.url, response);
      },
    },
  };
}

function runWorker(request: Request, ctx = { waitUntil: vi.fn() }) {
  const env = {
    SEO_API_ORIGIN: API,
    ASSETS: {
      fetch: async () =>
        new Response(SHELL, { status: 200, headers: { 'content-type': 'text/html' } }),
    },
  };
  return worker.fetch(request, env, ctx);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('injectSeoBody', () => {
  it('puts the body inside #root, once', () => {
    const once = injectSeoBody(SHELL, '<div id="seo-content"><h1>X</h1></div>');
    expect(once).toContain('<div id="root"><div id="seo-content"><h1>X</h1></div></div>');
    expect(injectSeoBody(once, '<div id="seo-content"><h1>X</h1></div>')).toBe(once);
  });

  it('leaves a shell with no empty #root alone', () => {
    const odd = '<html><body><main></main></body></html>';
    expect(injectSeoBody(odd, '<div id="seo-content">x</div>')).toBe(odd);
  });

  it('does not treat `$&` in a body as a replacement pattern', () => {
    const out = injectSeoBody(SHELL, '<div id="seo-content">$& $1 costs $</div>');
    expect(out).toContain('$& $1 costs $');
  });
});

describe('isCatalogPath', () => {
  it.each(['/p/x', '/products/abc', '/stores/the-oxy-store', '/merchants/gog', '/brands/apple'])(
    'is catalogue: %s',
    (path) => expect(isCatalogPath(path)).toBe(true),
  );
  it.each(['/', '/cart', '/explore', '/settings/general', '/p/', '/p/a/b'])(
    'is not catalogue: %s',
    (path) => expect(isCatalogPath(path)).toBe(false),
  );
});

describe('a catalog page without JavaScript', () => {
  it('carries its h1, offer table and a crawlable link in the HTML', async () => {
    vi.stubGlobal('fetch', async () => apiJson(documentPayload()));
    const response = await runWorker(navigation('/p/iphone-16-pro'));
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<h1>iPhone 16 Pro</h1>');
    expect(html).toContain('<a href="/p/iphone-16-pro?variant=cv-1">Buy on Mercaria</a>');
    expect(html).toContain('1299.00 EUR');
    expect(html).toMatch(/<link rel="canonical" href="https:\/\/mercaria\.co\/p\/iphone-16-pro">/u);
    // The hostile seller name is escaped, never executed.
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    // Hidden only while JavaScript runs.
    expect(html).toContain('#seo-content{display:none!important}');
    expect(html).toContain('<noscript><style>#seo-home,#seo-content{display:flex!important}');
  });
});

describe('when the SEO API is not answering', () => {
  it('serves the shell unchanged when the routes are switched off (404)', async () => {
    vi.stubGlobal('fetch', async () => new Response('Not found', { status: 404 }));
    const response = await runWorker(navigation('/p/iphone-16-pro'));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(SHELL);
  });

  it('answers a catalog page with 503 and Retry-After when the API errors', async () => {
    vi.stubGlobal('fetch', async () => new Response('boom', { status: 500 }));
    const response = await runWorker(navigation('/p/iphone-16-pro'));
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('120');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  });

  it('answers a catalog page with 503 when the API times out', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new DOMException('timed out', 'TimeoutError');
    });
    expect((await runWorker(navigation('/stores/the-oxy-store'))).status).toBe(503);
  });

  it('still serves a private or app-only screen as the shell', async () => {
    vi.stubGlobal('fetch', async () => new Response('boom', { status: 500 }));
    const response = await runWorker(navigation('/cart'));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(SHELL);
  });

  it('serves the last good rendering of the SAME page when there is one', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', cache);
    const ctx = { waitUntil: vi.fn() };

    vi.stubGlobal('fetch', async () => apiJson(documentPayload()));
    const fresh = await runWorker(navigation('/p/iphone-16-pro'), ctx);
    expect(fresh.status).toBe(200);
    await Promise.all(ctx.waitUntil.mock.calls.map(([promise]) => promise));
    expect(cache.store.size).toBe(1);

    vi.stubGlobal('fetch', async () => new Response('boom', { status: 502 }));
    const stale = await runWorker(navigation('/p/iphone-16-pro'));
    expect(stale.status).toBe(200);
    expect(stale.headers.get('x-seo-cache')).toBe('stale');
    expect(await stale.text()).toContain('<h1>iPhone 16 Pro</h1>');

    // …and a DIFFERENT page gets no borrowed copy.
    const other = await runWorker(navigation('/p/another-product'));
    expect(other.status).toBe(503);
  });
});

describe('a product that does not exist', () => {
  it('answers 404 and noindex', async () => {
    vi.stubGlobal('fetch', async () => apiJson({ outcome: 'not_found' }));
    const response = await runWorker(navigation('/p/this-product-does-not-exist'));
    expect(response.status).toBe(404);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  });
});

describe('sitemaps', () => {
  it('serves the last known good sitemap when the API fails', async () => {
    const cache = memoryCache();
    vi.stubGlobal('caches', cache);
    const ctx = { waitUntil: vi.fn() };
    const xml = '<?xml version="1.0"?><sitemapindex></sitemapindex>';

    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(xml, { status: 200, headers: { 'content-type': 'application/xml' } }),
    );
    const good = await runWorker(new Request(`${ORIGIN}/sitemap.xml`), ctx);
    expect(await good.text()).toBe(xml);
    await Promise.all(ctx.waitUntil.mock.calls.map(([promise]) => promise));

    vi.stubGlobal('fetch', async () => new Response('boom', { status: 500 }));
    const fallback = await runWorker(new Request(`${ORIGIN}/sitemap.xml`));
    expect(fallback.status).toBe(200);
    expect(await fallback.text()).toBe(xml);
  });

  it('answers 404 for a sitemap page it never had', async () => {
    vi.stubGlobal('fetch', async () => new Response('boom', { status: 500 }));
    const response = await runWorker(new Request(`${ORIGIN}/sitemaps/products/3.xml`));
    expect(response.status).toBe(404);
  });
});
