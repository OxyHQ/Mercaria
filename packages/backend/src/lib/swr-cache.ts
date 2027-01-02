/**
 * A small stale-while-revalidate cache with single-flight, for the SEO reads that
 * are expensive and whose answer changes slowly: a sitemap page, the sitemap
 * index, the price tracker.
 *
 * ## Why the API holds one at all
 *
 * A sitemap fetch arrives from a crawler, through an edge Worker with a
 * deadline, and a page over a catalogue of hundreds of thousands of rows is
 * never free. Without a cache every crawl recomputed every page, two crawlers at
 * once computed it twice, and a slow computation held its database connection
 * while every other request queued behind it. So:
 *
 *  - **single-flight** — concurrent requests for one key share ONE computation;
 *  - **fresh** within `ttlMs` — served from memory;
 *  - **stale-while-revalidate** within `staleMs` — served at once while ONE
 *    refresh runs in the background, so a crawler never waits on a recompute it
 *    did not need to;
 *  - **a failed refresh keeps the last good value** — an error is never cached and
 *    never replaces a good answer, and a cold miss that fails is the only case
 *    that throws.
 *
 * Per process, deliberately: each API task warms its own copy, and nothing here
 * needs to agree across tasks because every value is derived from the same rows.
 */

import { log } from './logger.js';

interface Entry {
  value: unknown;
  storedAt: number;
}

export interface ReadCacheOptions {
  /** How long a value is served without a refresh. */
  readonly ttlMs: number;
  /** How long past `ttlMs` a value may still be served while it refreshes. */
  readonly staleMs: number;
}

export class ReadCache {
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Drop everything. Tests use it; so can an operator's restart. */
  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
  }

  async get<T>(key: string, options: ReadCacheOptions, load: () => Promise<T>): Promise<T> {
    const entry = this.entries.get(key);
    const age = entry === undefined ? Number.POSITIVE_INFINITY : this.now() - entry.storedAt;

    if (entry !== undefined && age <= options.ttlMs) return entry.value as T;

    if (entry !== undefined && age <= options.ttlMs + options.staleMs) {
      // Serve the stale copy and refresh ONCE in the background. A failed refresh
      // is logged and leaves the stale value in place.
      void this.refresh(key, load).catch((error: unknown) => {
        log.general.warn({ err: error, key }, '[seo] background refresh failed; serving stale');
      });
      return entry.value as T;
    }

    try {
      return (await this.refresh(key, load)) as T;
    } catch (error) {
      // Too old to serve as "fresh or stale-while-revalidate", but better than an
      // error to a crawler while the source is unreachable.
      if (entry !== undefined) {
        log.general.warn({ err: error, key }, '[seo] refresh failed; serving an expired value');
        return entry.value as T;
      }
      throw error;
    }
  }

  private refresh(key: string, load: () => Promise<unknown>): Promise<unknown> {
    const running = this.inFlight.get(key);
    if (running !== undefined) return running;
    const promise = load()
      .then((value) => {
        this.entries.set(key, { value, storedAt: this.now() });
        return value;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });
    this.inFlight.set(key, promise);
    return promise;
  }
}

/** The one cache the SEO reads share. */
export const seoReadCache = new ReadCache();

/** A day: how long an expired value is still better than an error. */
export const SEO_STALE_MS = 24 * 60 * 60 * 1_000;
