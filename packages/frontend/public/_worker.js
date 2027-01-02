/**
 * The Mercaria storefront's Cloudflare Worker (Static Assets, advanced mode).
 *
 * Three jobs:
 *
 *  1. **MIME correctness for the SPA shell.** Cloudflare's asset pipeline
 *     returns `index.html` for any path that does not match a static file,
 *     regardless of `_redirects`, so a stale hashed `.css`/`.js` URL from a
 *     previous deploy comes back as HTML and the browser rejects it. This
 *     worker turns that into a clean 404.
 *
 *  2. **Server-readable metadata (#75).** Before serving a document it asks the
 *     API what that URL is: a redirect, a page with a rendered `<head>`, an
 *     address that does not exist, or nothing this domain publishes metadata
 *     for. The `<head>` MARKUP is composed by the API
 *     (`services/seo/head.ts`), where a type-checker and a test runner reach
 *     it; this file performs the one string splice, and
 *     `seo-no-js-render.test.ts` in the backend imports {@link injectSeoHead}
 *     and drives it over the real shell so the no-JavaScript render is checked
 *     rather than assumed.
 *
 *  3. **Status and content without JavaScript.** A path that is not a screen of
 *     the app answers 404 (with the shell, so the app still draws its own
 *     not-found screen), private screens are sent `noindex`, and `/` carries
 *     its head and readable content. The tables are in `_seo.js`.
 *
 * ## It FAILS OPEN on every lookup
 *
 * No `SEO_API_ORIGIN`, a slow API, a non-200, unparseable JSON, a shell with no
 * `</head>` — every one of them serves the storefront exactly as it would
 * without this file. The one thing that must never happen is a redirect or a
 * 404 invented because a lookup failed, so a lookup produces one only from an
 * explicit, successfully-parsed answer.
 */

import { HOME_HEAD, injectHomeBody, isAppRoute, isNoindexPath, isPrivatePath } from './_seo.js';

const STATIC_EXTENSIONS = new Set([
  '.css',
  '.js',
  '.mjs',
  '.json',
  '.map',
  '.wasm',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.ico',
  '.webp',
  '.avif',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.mp3',
  '.mp4',
  '.webm',
  '.ogg',
  '.wav',
  '.pdf',
  '.xml',
  '.txt',
]);

/** How long the worker waits for the API before serving the shell unchanged. */
const SEO_TIMEOUT_MS = 1500;

/**
 * How long the worker waits for a sitemap. A sitemap is not a page view: a
 * crawler fetches it rarely and waits for it, Cloudflare then holds the answer
 * for an hour, and it has no static fallback, so giving up at the page-metadata
 * budget turned every slow answer into a missing file. The API answers a sitemap
 * page well inside this (it is generated set-based and cached in memory); the
 * budget only has to outlast a cold start.
 */
const SITEMAP_TIMEOUT_MS = 25000;

/**
 * The crawl artefacts the API serves, mapped to the path it serves them at.
 *
 * `/sitemaps/<collection>/<page>.xml` is handled by prefix below. These are
 * proxied rather than redirected: a crawler asked `mercaria.co` for them and a
 * hop to another host is a hop some crawlers do not take.
 */
const CRAWL_ARTEFACTS = new Map([
  ['/robots.txt', '/seo/robots.txt'],
  ['/sitemap.xml', '/seo/sitemap.xml'],
]);

const SITEMAP_PREFIX = '/sitemaps/';

/**
 * The paths whose page IS catalogue data: a product, a listing, a store, a
 * merchant, a brand, a family, a category. When the API that knows them cannot
 * answer, serving the empty app shell as a 200 would tell a crawler "this page
 * exists and has no content", so these get a cached copy or a 503 instead.
 */
const CATALOG_PATH = /^\/(p|products|stores|merchants|brands|categories|families)\/[^/]+\/?$/;

export function isCatalogPath(pathname) {
  return CATALOG_PATH.test(pathname);
}

/** How long a rendered page or sitemap is kept as the last known good copy. */
const LAST_KNOWN_GOOD_SECONDS = 7 * 24 * 60 * 60;

/** How long a crawler is told to wait before asking again after a 503. */
const RETRY_AFTER_SECONDS = 120;

/**
 * The last-known-good store. `caches.default` is per colo and may be absent
 * (tests, other runtimes), so every use tolerates both.
 */
function lastKnownGoodCache() {
  try {
    return typeof caches !== 'undefined' && caches.default ? caches.default : null;
  } catch {
    return null;
  }
}

function lastKnownGoodKey(url, kind) {
  return new Request(`${url.origin}/__lkg__/${kind}${url.pathname}`, { method: 'GET' });
}

async function readLastKnownGood(url, kind) {
  const cache = lastKnownGoodCache();
  if (cache === null) return null;
  try {
    return (await cache.match(lastKnownGoodKey(url, kind))) || null;
  } catch {
    return null;
  }
}

function keepLastKnownGood(ctx, url, kind, bodyInit, extraHeaders) {
  const cache = lastKnownGoodCache();
  if (cache === null || !ctx || typeof ctx.waitUntil !== 'function') return;
  try {
    const copy = new Response(bodyInit, {
      headers: new Headers({
        ...(extraHeaders || {}),
        'cache-control': `public, max-age=${LAST_KNOWN_GOOD_SECONDS}`,
      }),
    });
    ctx.waitUntil(cache.put(lastKnownGoodKey(url, kind), copy).catch(() => {}));
  } catch {
    // A cache that will not take a copy is not a reason to fail the request.
  }
}

/**
 * A partner's referral link, `mercaria.co/r/<token>` (ADR 0005 D3).
 *
 * REDIRECTED to the API's `GET /r/:token`, never proxied. That route sets the
 * click's carrier as `__Host-mercaria_referral` — host-only by definition — and
 * `POST /referrals/bind` reads it on the API host. Proxied, the cookie would
 * land on `mercaria.co`, which no API request ever carries, and every
 * anonymous click would redirect fine and attribute nobody.
 *
 * The token is the link token's exact shape (`<base64url>.<base64url>`) and
 * nothing else: anything else under `/r/` falls through to the app, and the
 * query string is dropped because the API route reads none.
 */
const REFERRAL_LINK_PATH = /^\/r\/[A-Za-z0-9_-]{1,512}\.[A-Za-z0-9_-]{1,128}$/;

function getExtension(pathname) {
  const lastDot = pathname.lastIndexOf('.');
  return lastDot === -1 ? '' : pathname.slice(lastDot).toLowerCase();
}

/**
 * What the `Sec-Fetch-Dest` header says a browser is loading as a PAGE.
 * Anything else (`empty` for `fetch()`, `script`, `image`, `style`, `worker`…)
 * is a sub-resource or an API-like fetch, not a document.
 */
const DOCUMENT_FETCH_DESTINATIONS = new Set([
  'document',
  'iframe',
  'frame',
  'fencedframe',
  'embed',
  'object',
]);

/**
 * Could an HTML page satisfy this `Accept` header?
 *
 * A missing or empty header accepts anything, and so does the any-type wildcard
 * range — which is what `curl`, most HTTP libraries and Googlebot's fetcher send. The
 * server still decides the representation; a client that asks ONLY for another
 * type (`application/json`, `image/*`) is not asking for a page.
 */
function acceptsHtml(accept) {
  if (accept === null || accept.trim() === '') return true;
  return accept.split(',').some((range) => {
    const type = range.split(';')[0].trim().toLowerCase();
    return (
      type === '*/*' ||
      type === 'text/*' ||
      type === 'text/html' ||
      type === 'application/xhtml+xml'
    );
  });
}

/**
 * Is this a request for an HTML DOCUMENT?
 *
 * `GET`/`HEAD` for a path that is not a static file. The answer does NOT depend
 * on the `Accept` header naming `text/html`, nor on the user agent: a crawler
 * that sends the any-type wildcard range (or no Accept at all) is asking for the same page a
 * browser is, and it must be served the same server-rendered HTML. What is NOT a
 * document is a request a browser marks as a sub-resource (`Sec-Fetch-Dest` that
 * is not a document destination — the app's own `fetch()`), and one whose
 * `Accept` asks only for a non-HTML type (an API-like fetch).
 *
 * Exported for the backend's tests.
 */
export function isDocumentRequest(request, pathname) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  if (STATIC_EXTENSIONS.has(getExtension(pathname))) return false;
  const destination = request.headers.get('sec-fetch-dest');
  if (destination !== null && !DOCUMENT_FETCH_DESTINATIONS.has(destination.trim().toLowerCase())) {
    return false;
  }
  return acceptsHtml(request.headers.get('accept'));
}

/**
 * The tags the API's `<head>` fragment REPLACES.
 *
 * Each is removed from the shell before the fragment is appended, so the
 * document ends with exactly one title, one description, one canonical link and
 * one structured-data block. Without the removal a product page would carry the
 * shell's generic "Mercaria" title beside its own, and which one a crawler
 * believes is not something to leave to chance.
 */
function stripReplacedTags(html) {
  return html
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\b[^>]*>/gi, (tag) => (isReplacedMeta(tag) ? '' : tag))
    .replace(/<link\b[^>]*>/gi, (tag) => (isReplacedLink(tag) ? '' : tag))
    .replace(
      /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi,
      '',
    );
}

/** Does this `<meta>` tag carry a value the rendered head supplies? */
function isReplacedMeta(tag) {
  const lower = tag.toLowerCase();
  if (/\bname\s*=\s*["'](description|title|robots)["']/.test(lower)) return true;
  if (/\bproperty\s*=\s*["'](og|twitter):/.test(lower)) return true;
  if (/\bname\s*=\s*["']twitter:/.test(lower)) return true;
  return false;
}

/** Does this `<link>` tag carry a value the rendered head supplies? */
function isReplacedLink(tag) {
  const lower = tag.toLowerCase();
  if (/\brel\s*=\s*["']canonical["']/.test(lower)) return true;
  return /\brel\s*=\s*["']alternate["']/.test(lower) && /\bhreflang\s*=/.test(lower);
}

/**
 * Hide the prerendered content in JS-enabled browsers so the app shell paints
 * directly — no flash of the SEO snapshot.  A `<noscript>` override keeps it
 * visible for crawlers that run no JavaScript.
 *
 * Placed in `<head>` before `</head>` so the browser applies it on first paint.
 */
const PRERENDER_HIDE_STYLE =
  '<style id="seo-prerender-hide">#seo-home,#seo-content{display:none!important}</style>' +
  '<noscript><style>#seo-home,#seo-content{display:flex!important}</style></noscript>';

/**
 * Splice a rendered `<head>` fragment into the shell.
 *
 * Idempotent: if the prerender-hide style is already in the document it is not
 * re-injected, so a second call returns the same string.
 *
 * Returns the document UNCHANGED when there is no `</head>` to insert before —
 * a shell shaped differently from the one this was written against is a reason
 * to serve the app, not to mangle it.
 *
 * Exported for the backend's no-JavaScript render test, which drives this exact
 * function over the exact fragment the API produces.
 */
export function injectSeoHead(html, head) {
  if (typeof html !== 'string' || typeof head !== 'string' || head === '') return html;
  const stripped = stripReplacedTags(html);
  const closing = stripped.toLowerCase().lastIndexOf('</head>');
  if (closing === -1) return html;
  if (stripped.includes('id="seo-prerender-hide"')) {
    return stripped.slice(0, closing) + head + stripped.slice(closing);
  }
  return stripped.slice(0, closing) + PRERENDER_HIDE_STYLE + head + stripped.slice(closing);
}

/**
 * Put the page's server-rendered BODY inside `#root`, where React replaces it
 * when the app mounts (the home page's pattern). The body is built by the API
 * from the same facts as the head (`services/seo/body.ts`), so it is escaped
 * there; this file performs one string splice. A shell with no empty
 * `#root` is returned UNCHANGED, and a body already present is not doubled.
 *
 * Exported for the backend's no-JavaScript render test.
 */
export function injectSeoBody(html, body) {
  if (typeof html !== 'string' || typeof body !== 'string' || body === '') return html;
  if (html.includes('id="seo-content"')) return html;
  return html.replace('<div id="root"></div>', () => `<div id="root">${body}</div>`);
}

/** The API URL that answers what one storefront path is. */
function resolveEndpoint(apiOrigin, url) {
  const endpoint = new URL('/seo/resolve', apiOrigin);
  endpoint.searchParams.set('path', url.pathname + url.search);
  return endpoint;
}

/**
 * Ask the API about one path.
 *
 * Three answers, because the worker must treat them differently:
 *
 *  - `{ kind: 'ok', payload }` — a parsed outcome.
 *  - `{ kind: 'disabled' }` — the API answered 404: `SEO_ROUTES_ENABLED` is off
 *    and the routes are not mounted. That is the deliberate rollback lever, so
 *    the storefront is served exactly as it was before the metadata layer.
 *  - `{ kind: 'failed' }` — a timeout, a network error, a 5xx, unparseable
 *    JSON. The API is supposed to answer and did not. For a catalog page the
 *    worker serves a recent cached copy of the same page or a 503 with
 *    `Retry-After`; it never serves an empty shell as a 200.
 */
async function fetchResolution(apiOrigin, url) {
  try {
    const response = await fetch(resolveEndpoint(apiOrigin, url), {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(SEO_TIMEOUT_MS),
      // The API sets `Cache-Control` on this response; letting Cloudflare hold
      // it is what stops a crawl becoming one API request per page view.
      cf: { cacheEverything: true },
    });
    if (response.status === 404) return { kind: 'disabled' };
    if (!response.ok) return { kind: 'failed' };
    const body = await response.json();
    const payload = body?.data;
    return payload && typeof payload.outcome === 'string'
      ? { kind: 'ok', payload }
      : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

/**
 * Proxy one crawl artefact. The answer says WHY there is none, because the two
 * reasons are not the same thing to a crawler:
 *  - `{ kind: 'ok', response }`
 *  - `{ kind: 'missing' }` — the API answered 404: the page does not exist (or
 *    `SEO_ROUTES_ENABLED` is off). A 404 is true.
 *  - `{ kind: 'failed' }` — a timeout, a network error, a 5xx. The API did not
 *    answer; the file may well exist. That is a 503, never a 404.
 */
async function fetchCrawlArtefact(apiOrigin, apiPath, timeoutMs) {
  try {
    const response = await fetch(new URL(apiPath, apiOrigin), {
      signal: AbortSignal.timeout(timeoutMs),
      cf: { cacheEverything: true },
    });
    if (response.ok) return { kind: 'ok', response };
    return response.status === 404 ? { kind: 'missing' } : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

const assetWorker = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const extension = getExtension(pathname);
    const apiOrigin = env?.SEO_API_ORIGIN || '';

    // `302` and `no-store` for the API route's own reasons: a cached hop would
    // keep sending browsers past a revoked link without asking. `no-referrer`
    // so the API host is not told which post the click came from.
    if (apiOrigin !== '' && REFERRAL_LINK_PATH.test(pathname)) {
      return new Response(null, {
        status: 302,
        headers: {
          location: new URL(pathname, apiOrigin).href,
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
        },
      });
    }

    // One address per page (SEO M5): no trailing slash except for `/`. A 301 in
    // ONE hop, carrying the query string so attribution (`utm_*`) survives it.
    if (pathname.length > 1 && pathname.endsWith('/') && isDocumentRequest(request, pathname)) {
      const clean = pathname.replace(/\/+$/u, '') || '/';
      if (clean !== '/' && !clean.startsWith('//')) {
        return new Response(null, {
          status: 301,
          headers: { location: `${clean}${url.search}`, 'cache-control': 'public, max-age=3600' },
        });
      }
    }

    /**
     * `robots.txt` and the sitemaps come from the API, which renders them from
     * ONE disallow list and one indexability policy. When the API cannot answer
     * — including when `SEO_ROUTES_ENABLED` is off, which 404s — the static
     * assets the app ships are served instead. Those are the flag-off floor,
     * and a backend test keeps their rules in step with the rendered ones.
     */
    if (apiOrigin !== '') {
      const artefact = CRAWL_ARTEFACTS.get(pathname);
      const isSitemapPage = artefact === undefined && pathname.startsWith(SITEMAP_PREFIX);
      if (artefact !== undefined || isSitemapPage) {
        const isRobots = pathname === '/robots.txt';
        const result = await fetchCrawlArtefact(
          apiOrigin,
          artefact ?? `/seo${pathname}`,
          isRobots ? SEO_TIMEOUT_MS : SITEMAP_TIMEOUT_MS,
        );
        const proxied = result.kind === 'ok' ? result.response : null;
        if (proxied) {
          // Keep the last good copy: a sitemap fetch that fails later is then
          // answered with the previous sitemap instead of an error or a
          // one-URL static file that would tell a crawler the catalogue vanished.
          keepLastKnownGood(ctx, url, 'crawl', proxied.clone().body, {
            'content-type': proxied.headers.get('content-type') || 'application/xml',
          });
          return proxied;
        }
        const stale = await readLastKnownGood(url, 'crawl');
        if (stale) return stale;
        const isSitemapIndex = pathname === '/sitemap.xml';
        if (isSitemapPage || (isSitemapIndex && result.kind === 'failed')) {
          // A sitemap page has no static fallback, and neither has the index
          // while the API is merely failing: the one-URL static file would tell
          // a crawler the catalogue vanished. 404 only when the API said the
          // page does not exist; when it merely did not answer, the file is
          // there and a crawler must come back, so 503 and never a 404 that
          // would read as "this sitemap is gone".
          if (result.kind === 'missing') return new Response('Not Found', { status: 404 });
          return new Response('Service Unavailable', {
            status: 503,
            headers: {
              'retry-after': String(RETRY_AFTER_SECONDS),
              'cache-control': 'no-store',
              'content-type': 'text/plain; charset=utf-8',
            },
          });
        }
      }
    }

    /**
     * The metadata lookup, BEFORE the asset fetch, because a redirect must not
     * be preceded by rendering the page it redirects away from.
     */
    let resolution = null;
    let lookup = null;
    if (apiOrigin !== '' && isDocumentRequest(request, pathname)) {
      lookup = await fetchResolution(apiOrigin, url);
      resolution = lookup.kind === 'ok' ? lookup.payload : null;
      if (resolution && resolution.outcome === 'redirect' && resolution.redirect) {
        const location = resolution.redirect.location;
        const status = resolution.redirect.status;
        // Composed by the API from a REGISTERED route and never from anything a
        // caller supplied, and re-checked here for the one property this file
        // can check on its own: it is a path on this origin.
        if (
          typeof location === 'string' &&
          location.startsWith('/') &&
          !location.startsWith('//')
        ) {
          return new Response(null, {
            status: status === 308 ? 308 : 301,
            headers: { location, 'cache-control': 'public, max-age=3600' },
          });
        }
      }
    }

    // A page is rewritten per path, so the shell's validators must not answer it.
    let assetRequest = request;
    if (!STATIC_EXTENSIONS.has(extension)) {
      assetRequest = new Request(request);
      assetRequest.headers.delete('if-none-match');
      assetRequest.headers.delete('if-modified-since');
    }
    const assetResponse = await env.ASSETS.fetch(assetRequest);
    const contentType = assetResponse.headers.get('content-type') || '';

    // The platform returned an HTML fallback for a static-asset URL, so the
    // file does not exist (a stale hashed bundle from a previous deploy).
    if (STATIC_EXTENSIONS.has(extension) && contentType.includes('text/html')) {
      return new Response('Not Found', { status: 404 });
    }

    // Content-addressed bundles are immutable.
    if (pathname.startsWith('/_expo/static/') && !contentType.includes('text/html')) {
      const headers = new Headers(assetResponse.headers);
      headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        headers,
      });
    }

    const isRead = request.method === 'GET' || request.method === 'HEAD';
    if (!isRead || !contentType.includes('text/html') || assetResponse.status !== 200) {
      return assetResponse;
    }

    const headers = new Headers(assetResponse.headers);
    headers.delete('etag');

    /**
     * The API that knows this catalogue page was supposed to answer and did
     * not. Serving the empty shell here would be a 200 with no content — a soft
     * error a crawler indexes. The last rendered copy of the SAME page is
     * served when there is one; otherwise a 503 says "try again", which every
     * crawler treats as temporary. (A 404 from the API means the routes are
     * switched off, which is the rollback lever and serves the shell as before.)
     */
    if (lookup?.kind === 'failed' && isCatalogPath(pathname)) {
      const stale = await readLastKnownGood(url, 'page');
      if (stale) {
        const staleHeaders = new Headers(stale.headers);
        staleHeaders.set('X-Seo-Cache', 'stale');
        staleHeaders.set('Cache-Control', 'public, max-age=0, must-revalidate');
        return new Response(request.method === 'HEAD' ? null : stale.body, {
          status: 200,
          headers: staleHeaders,
        });
      }
      headers.set('Retry-After', String(RETRY_AFTER_SECONDS));
      headers.set('Cache-Control', 'no-store');
      headers.set('X-Robots-Tag', 'noindex');
      return new Response(request.method === 'HEAD' ? null : assetResponse.body, {
        status: 503,
        headers,
      });
    }

    /**
     * Two ways to be a 404: no screen claims the path, or the API matched it
     * against a live route and the thing it names does not exist. The SPA still
     * renders its own not-found screen; the STATUS is what stops a crawler
     * collecting a soft 404.
     */
    if (resolution?.outcome === 'gone' && isAppRoute(pathname)) {
      // 410: the thing existed and is permanently gone. The app still draws its
      // own not-found screen, with links for a person; the STATUS is what tells a
      // crawler to drop the URL now rather than re-check it for weeks.
      headers.set('X-Robots-Tag', 'noindex');
      headers.set('Cache-Control', 'public, max-age=300');
      return new Response(request.method === 'HEAD' ? null : assetResponse.body, {
        status: 410,
        headers,
      });
    }
    if (resolution?.outcome === 'not_found' || !isAppRoute(pathname)) {
      headers.set('X-Robots-Tag', 'noindex');
      return new Response(assetResponse.body, { status: 404, headers });
    }

    if (isPrivatePath(pathname) || isNoindexPath(pathname)) {
      headers.set('X-Robots-Tag', 'noindex');
    }

    // The front page keeps its own head (`HOME_HEAD`: the Organization, WebSite
    // and SoftwareApplication graph) — the API supplies only the crawlable
    // links beside it — so the API's lighter head never replaces it.
    const head =
      pathname !== '/' && resolution?.outcome === 'document' && typeof resolution.head === 'string'
        ? resolution.head
        : '';
    if (pathname !== '/' && head === '') {
      return new Response(assetResponse.body, { status: 200, headers });
    }

    let html = await assetResponse.text();
    const body =
      resolution?.outcome === 'document' && typeof resolution.document?.bodyHtml === 'string'
        ? resolution.document.bodyHtml
        : '';
    if (pathname === '/') html = injectHomeBody(injectSeoHead(html, HOME_HEAD), body);
    const page = pathname === '/' ? html : injectSeoBody(injectSeoHead(html, head), body);
    // The body is now per-URL rather than the shared shell, so it must not be
    // cached under the shell's key. The API's own metadata response is what is
    // cached; this document is composed per request from it.
    headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
    headers.delete('content-length');
    if (request.method === 'GET' && isCatalogPath(pathname) && body !== '') {
      keepLastKnownGood(ctx, url, 'page', page, {
        'content-type': headers.get('content-type') || 'text/html; charset=utf-8',
      });
    }
    return new Response(request.method === 'HEAD' ? null : page, { status: 200, headers });
  },
};

export default assetWorker;
