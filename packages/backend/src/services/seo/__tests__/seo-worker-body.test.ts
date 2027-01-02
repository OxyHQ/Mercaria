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

import { afterEach, describe, expect, it } from 'vitest';
import worker, {
  injectSeoBody,
  isCatalogPath,
  isDocumentRequest,
} from '../../../../../frontend/public/_worker.js';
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

function runWorker(
  request: Request,
  ctx: { waitUntil: (promise: Promise<unknown>) => void } = makeCtx(),
) {
  const env = {
    SEO_API_ORIGIN: API,
    ASSETS: {
      fetch: async () =>
        new Response(SHELL, { status: 200, headers: { 'content-type': 'text/html' } }),
    },
  };
  return worker.fetch(request, env, ctx);
}

/**
 * Global stubs WITHOUT vitest's `vi.stubGlobal`: this file also runs under
 * `bun test` (the runtime production serves on), whose `vi` has no
 * `stubGlobal`/`unstubAllGlobals`, so the stubs are plain assignments that
 * `afterEach` puts back.
 */
type GlobalSlot = 'fetch' | 'caches';
const originals = new Map<GlobalSlot, unknown>();

function stubGlobal(name: GlobalSlot, value: unknown): void {
  if (!originals.has(name)) originals.set(name, (globalThis as Record<string, unknown>)[name]);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

afterEach(() => {
  for (const [name, value] of originals) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  originals.clear();
});

/** A `ctx.waitUntil` that remembers what it was given, so a test can await it. */
function makeCtx() {
  const pending: Promise<unknown>[] = [];
  return { waitUntil: (promise: Promise<unknown>) => void pending.push(promise), pending };
}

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
    stubGlobal('fetch', async () => apiJson(documentPayload()));
    const response = await runWorker(navigation('/p/iphone-16-pro'));
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<h1>iPhone 16 Pro</h1>');
    expect(html).toContain('<a href="/p/iphone-16-pro?variant=cv-1">Buy on Mercaria</a>');
    expect(html).toContain('<td>1299.00</td><td>EUR</td>');
    expect(html).toMatch(
      /<link data-rh="true" rel="canonical" href="https:\/\/mercaria\.co\/p\/iphone-16-pro">/u,
    );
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
    stubGlobal('fetch', async () => new Response('Not found', { status: 404 }));
    const response = await runWorker(navigation('/p/iphone-16-pro'));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(SHELL);
  });

  it('answers a catalog page with 503 and Retry-After when the API errors', async () => {
    stubGlobal('fetch', async () => new Response('boom', { status: 500 }));
    const response = await runWorker(navigation('/p/iphone-16-pro'));
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('120');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  });

  it('answers a catalog page with 503 when the API times out', async () => {
    stubGlobal('fetch', async () => {
      throw new DOMException('timed out', 'TimeoutError');
    });
    expect((await runWorker(navigation('/stores/the-oxy-store'))).status).toBe(503);
  });

  it('still serves a private or app-only screen as the shell', async () => {
    stubGlobal('fetch', async () => new Response('boom', { status: 500 }));
    const response = await runWorker(navigation('/cart'));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(SHELL);
  });

  it('serves the last good rendering of the SAME page when there is one', async () => {
    const cache = memoryCache();
    stubGlobal('caches', cache);
    const ctx = makeCtx();

    stubGlobal('fetch', async () => apiJson(documentPayload()));
    const fresh = await runWorker(navigation('/p/iphone-16-pro'), ctx);
    expect(fresh.status).toBe(200);
    await Promise.all(ctx.pending);
    expect(cache.store.size).toBe(1);

    stubGlobal('fetch', async () => new Response('boom', { status: 502 }));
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
    stubGlobal('fetch', async () => apiJson({ outcome: 'not_found' }));
    const response = await runWorker(navigation('/p/this-product-does-not-exist'));
    expect(response.status).toBe(404);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  });
});

/**
 * Every way a client can ask for the SAME page.
 *
 * Production served the server-rendered page only to a request whose `Accept`
 * named `text/html`; `curl`, Googlebot's default fetch and any HTTP library send the
 * any-type wildcard range (or nothing) and were handed the empty shell at 200. A
 * document is a document whoever asks.
 */
const ASK_FOR_A_PAGE: readonly [string, Record<string, string>][] = [
  ['a browser navigation', { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' }],
  ['curl’s default Accept', { accept: '*/*' }],
  ['no Accept header at all', {}],
  ['Googlebot with its default Accept', { 'user-agent': 'Googlebot/2.1', accept: '*/*' }],
  ['a browser navigation with Sec-Fetch-Dest: document', { 'sec-fetch-dest': 'document' }],
  ['text/* only', { accept: 'text/*' }],
];

function asking(path: string, headers: Record<string, string>, method = 'GET'): Request {
  return new Request(`${ORIGIN}${path}`, { method, headers });
}

describe('a document is a document whatever the client sends', () => {
  it.each(ASK_FOR_A_PAGE)('renders the product page for %s', async (_label, headers) => {
    stubGlobal('fetch', async () => apiJson(documentPayload()));
    const response = await runWorker(asking('/p/iphone-16-pro', headers));
    const html = await response.text();
    expect(response.status).toBe(200);
    // Not the 2.8 KB empty shell: a unique title, a canonical, JSON-LD and a body.
    expect(html).not.toBe(SHELL);
    expect(html).toContain('<h1>iPhone 16 Pro</h1>');
    expect(html).toMatch(
      /<link data-rh="true" rel="canonical" href="https:\/\/mercaria\.co\/p\/iphone-16-pro">/u,
    );
    expect(html).toContain('application/ld+json');
    expect(html).toMatch(/<div id="root"><div id="seo-content"/u);
  });

  it.each(ASK_FOR_A_PAGE)(
    'serves the SAME bytes for %s as for a browser',
    async (_label, headers) => {
      stubGlobal('fetch', async () => apiJson(documentPayload()));
      const browser = await (await runWorker(navigation('/p/iphone-16-pro'))).text();
      const other = await (await runWorker(asking('/p/iphone-16-pro', headers))).text();
      expect(other).toBe(browser);
    },
  );

  it.each(ASK_FOR_A_PAGE)('renders a merchant page for %s', async (_label, headers) => {
    stubGlobal('fetch', async () => apiJson(documentPayload()));
    const response = await runWorker(asking('/merchants/mercadona', headers));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<h1>iPhone 16 Pro</h1>');
  });

  it.each(ASK_FOR_A_PAGE)(
    'answers a HEAD request for %s with the page’s status',
    async (_label, headers) => {
      stubGlobal('fetch', async () => apiJson(documentPayload()));
      const response = await runWorker(asking('/p/iphone-16-pro', headers, 'HEAD'));
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('');
    },
  );

  it.each(ASK_FOR_A_PAGE)(
    'answers an unknown product with a real 404 for %s',
    async (_label, headers) => {
      stubGlobal('fetch', async () => apiJson({ outcome: 'not_found' }));
      const response = await runWorker(
        asking('/p/this-product-does-not-exist-0000000000', headers),
      );
      expect(response.status).toBe(404);
      expect(response.headers.get('x-robots-tag')).toBe('noindex');
    },
  );

  it.each(ASK_FOR_A_PAGE)(
    'answers an unknown merchant with a real 404 for %s',
    async (_label, headers) => {
      stubGlobal('fetch', async () => apiJson({ outcome: 'not_found' }));
      expect((await runWorker(asking('/merchants/nobody-sells-here', headers))).status).toBe(404);
    },
  );

  it.each(ASK_FOR_A_PAGE)(
    'never serves an empty 200 shell for %s when the API fails',
    async (_label, headers) => {
      stubGlobal('fetch', async () => new Response('boom', { status: 500 }));
      const response = await runWorker(asking('/p/iphone-16-pro', headers));
      expect(response.status).toBe(503);
      expect(response.headers.get('retry-after')).toBe('120');
      expect(await response.text()).not.toBe('');
    },
  );

  it.each(ASK_FOR_A_PAGE)(
    'serves the last good copy for %s when the API fails later',
    async (_label, headers) => {
      const cache = memoryCache();
      stubGlobal('caches', cache);
      const ctx = makeCtx();
      stubGlobal('fetch', async () => apiJson(documentPayload()));
      await runWorker(asking('/p/iphone-16-pro', headers), ctx);
      await Promise.all(ctx.pending);
      stubGlobal('fetch', async () => new Response('boom', { status: 502 }));
      const stale = await runWorker(asking('/p/iphone-16-pro', headers));
      expect(stale.status).toBe(200);
      expect(stale.headers.get('x-seo-cache')).toBe('stale');
      expect(await stale.text()).toContain('<h1>iPhone 16 Pro</h1>');
    },
  );

  it('gives the home page its catalogue links for a wildcard Accept too', async () => {
    const homeDocument = composeDocument({
      routeId: 'home',
      facts: {
        title: 'Mercaria',
        entityName: 'Mercaria',
        imageUrls: [],
        breadcrumbs: [],
        gtins: [],
        offers: [],
        variantNames: [],
        sectionsOnly: true,
        sections: [
          {
            id: 'categories',
            heading: 'Categories',
            links: [{ name: 'Women', path: '/categories/women' }],
          },
        ],
      },
      canonicalUrl: `${ORIGIN}/`,
      origin: ORIGIN,
      indexability: INDEXABLE,
    });
    stubGlobal('fetch', async () =>
      apiJson({ outcome: 'document', document: homeDocument, head: renderSeoHead(homeDocument) }),
    );
    const html = await (await runWorker(asking('/', { accept: '*/*' }))).text();
    expect(html).toContain('<a href="/categories/women">Women</a>');
  });
});

describe('what is NOT a document is left alone', () => {
  it('never asks the API about a hashed static asset, whatever the Accept', async () => {
    let lookups = 0;
    stubGlobal('fetch', async () => {
      lookups += 1;
      return apiJson({ outcome: 'not_found' });
    });
    for (const accept of ['*/*', 'text/html', '']) {
      const response = await runWorker(
        asking('/_expo/static/js/web/entry-abc123.js', accept === '' ? {} : { accept }),
      );
      // The stub asset pipeline answers an HTML shell for it, which is the
      // "stale bundle" case: a clean 404, and never a lookup or an injected page.
      expect(response.status).toBe(404);
    }
    expect(lookups).toBe(0);
  });

  it.each([
    ['an API-like fetch that asks only for JSON', { accept: 'application/json' }],
    ['the app’s own fetch() (Sec-Fetch-Dest: empty)', { accept: '*/*', 'sec-fetch-dest': 'empty' }],
    ['an image request', { accept: 'image/avif,image/webp,*/*', 'sec-fetch-dest': 'image' }],
    ['a script load', { accept: '*/*', 'sec-fetch-dest': 'script' }],
    ['a service-worker revalidation', { accept: 'image/*', 'sec-fetch-dest': 'serviceworker' }],
  ])('does not pay for a page lookup: %s', async (_label, headers) => {
    let lookups = 0;
    stubGlobal('fetch', async () => {
      lookups += 1;
      return apiJson(documentPayload());
    });
    await runWorker(asking('/p/iphone-16-pro', headers));
    expect(lookups).toBe(0);
    expect(isDocumentRequest(asking('/p/iphone-16-pro', headers), '/p/iphone-16-pro')).toBe(false);
  });

  it('does not treat a write as a document', () => {
    expect(isDocumentRequest(asking('/p/x', { accept: '*/*' }, 'POST'), '/p/x')).toBe(false);
    expect(isDocumentRequest(asking('/p/x', { accept: '*/*' }, 'OPTIONS'), '/p/x')).toBe(false);
  });

  it('still redirects a referral link to the API, before any lookup', async () => {
    let lookups = 0;
    stubGlobal('fetch', async () => {
      lookups += 1;
      return apiJson({ outcome: 'not_found' });
    });
    const response = await runWorker(
      asking('/r/eyJsaW5rSWQiOiJ4In0.c2lnbmF0dXJl', { accept: '*/*' }),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(`${API}/r/eyJsaW5rSWQiOiJ4In0.c2lnbmF0dXJl`);
    expect(lookups).toBe(0);
  });

  it('keeps following a redirect the API names, for a wildcard Accept as for a browser', async () => {
    stubGlobal('fetch', async () =>
      apiJson({
        outcome: 'redirect',
        redirect: { status: 301, location: '/p/new-slug', reason: 'merged' },
      }),
    );
    const response = await runWorker(asking('/p/old-slug', { accept: '*/*' }));
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe('/p/new-slug');
  });
});

describe('sitemaps', () => {
  it('serves the last known good sitemap when the API fails', async () => {
    const cache = memoryCache();
    stubGlobal('caches', cache);
    const ctx = makeCtx();
    const xml = '<?xml version="1.0"?><sitemapindex></sitemapindex>';

    stubGlobal(
      'fetch',
      async () =>
        new Response(xml, { status: 200, headers: { 'content-type': 'application/xml' } }),
    );
    const good = await runWorker(new Request(`${ORIGIN}/sitemap.xml`), ctx);
    expect(await good.text()).toBe(xml);
    await Promise.all(ctx.pending);

    stubGlobal('fetch', async () => new Response('boom', { status: 500 }));
    const fallback = await runWorker(new Request(`${ORIGIN}/sitemap.xml`));
    expect(fallback.status).toBe(200);
    expect(await fallback.text()).toBe(xml);
  });

  it('answers 503 with Retry-After, not 404, when the API fails and no copy exists', async () => {
    stubGlobal('fetch', async () => new Response('boom', { status: 500 }));
    const response = await runWorker(new Request(`${ORIGIN}/sitemaps/products/3.xml`));
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).not.toBeNull();
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('answers 503, not the one-URL static file, when the INDEX fails and no copy exists', async () => {
    stubGlobal('fetch', async () => new Response('boom', { status: 500 }));
    const response = await runWorker(new Request(`${ORIGIN}/sitemap.xml`));
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).not.toBeNull();
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('answers 503, not 404, when the API does not answer at all', async () => {
    stubGlobal('fetch', async () => {
      throw new Error('timed out');
    });
    const response = await runWorker(new Request(`${ORIGIN}/sitemaps/products/3.xml`));
    expect(response.status).toBe(503);
  });

  it('answers 404 for a sitemap page the API says does not exist', async () => {
    stubGlobal('fetch', async () => new Response('Not found', { status: 404 }));
    const response = await runWorker(new Request(`${ORIGIN}/sitemaps/products/99.xml`));
    expect(response.status).toBe(404);
  });

  it('waits for a sitemap page longer than it waits for page metadata', async () => {
    const xml = '<?xml version="1.0"?><urlset></urlset>';
    stubGlobal('fetch', async () => {
      await new Promise((resolve) => setTimeout(resolve, 1700));
      return new Response(xml, { status: 200, headers: { 'content-type': 'application/xml' } });
    });
    const response = await runWorker(new Request(`${ORIGIN}/sitemaps/products/1.xml`));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(xml);
  });

  it('serves the last known good page when a sitemap page fetch fails later', async () => {
    const cache = memoryCache();
    stubGlobal('caches', cache);
    const ctx = makeCtx();
    const xml = '<?xml version="1.0"?><urlset></urlset>';
    stubGlobal(
      'fetch',
      async () =>
        new Response(xml, { status: 200, headers: { 'content-type': 'application/xml' } }),
    );
    await runWorker(new Request(`${ORIGIN}/sitemaps/products/1.xml`), ctx);
    await Promise.all(ctx.pending);
    stubGlobal('fetch', async () => new Response('boom', { status: 502 }));
    const fallback = await runWorker(new Request(`${ORIGIN}/sitemaps/products/1.xml`));
    expect(fallback.status).toBe(200);
    expect(await fallback.text()).toBe(xml);
  });
});

describe('the home page', () => {
  it('keeps its own head and copy and gains the API’s crawlable links beside them', async () => {
    const homeDocument = composeDocument({
      routeId: 'home',
      facts: {
        title: 'Mercaria',
        entityName: 'Mercaria',
        imageUrls: [],
        breadcrumbs: [],
        gtins: [],
        offers: [],
        variantNames: [],
        sectionsOnly: true,
        sections: [
          {
            id: 'categories',
            heading: 'Categories',
            links: [{ name: 'Home & garden', path: '/categories/home-garden' }],
          },
        ],
      },
      canonicalUrl: `${ORIGIN}/`,
      origin: ORIGIN,
      indexability: INDEXABLE,
    });
    stubGlobal('fetch', async () =>
      apiJson({ outcome: 'document', document: homeDocument, head: renderSeoHead(homeDocument) }),
    );
    const html = await (await runWorker(navigation('/'))).text();
    // The static copy (and its richer JSON-LD) is the Worker's own…
    expect(html).toContain('id="seo-home"');
    expect(html).toContain('"@type":"SoftwareApplication"');
    expect(html).toContain('<title>Mercaria — compare prices, buy new and secondhand</title>');
    // …and the API's links sit beside it, with no second H1.
    expect(html).toContain('<a href="/categories/home-garden">Home &amp; garden</a>');
    expect((html.match(/<h1>/gu) ?? []).length).toBe(1);
  });
});

describe('status and robots', () => {
  it('a gone thing is a 410 with noindex, never a redirect home', async () => {
    stubGlobal('fetch', async () => apiJson({ outcome: 'gone' }));
    const response = await runWorker(navigation('/p/discontinued-thing'));
    expect(response.status).toBe(410);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expect(response.headers.get('location')).toBeNull();
  });

  it('a seller profile is noindex by default yet stays crawlable (200)', async () => {
    stubGlobal('fetch', async () => apiJson({ outcome: 'no_document' }));
    const response = await runWorker(navigation('/sellers/oxy-user-1'));
    expect(response.status).toBe(200);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  });
});

describe('one address per page', () => {
  it('301s a trailing slash to the bare path in one hop, keeping the query', async () => {
    const response = await runWorker(navigation('/p/some-product/?utm_source=newsletter'));
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe('/p/some-product?utm_source=newsletter');
  });

  it('leaves the root alone', async () => {
    stubGlobal('fetch', async () => apiJson({ outcome: 'no_document' }));
    expect((await runWorker(navigation('/'))).status).toBe(200);
  });
});
