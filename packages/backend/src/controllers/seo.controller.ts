/**
 * The public routing and SEO controller (THIN) — #75.
 *
 * Four handlers, all reads, all cacheable, none of which decides anything: the
 * resolver, the policy, the renderers and the registry are the services'.
 *
 * ## Why `/seo/resolve` returns the rendered HEAD as well as the document
 *
 * The Cloudflare Worker is plain JavaScript with no type-checker and no test
 * runner in this repository. Every decision that can be got wrong — which tags,
 * which order, what is escaped, whether a `noindex` page carries structured
 * data — is made in `services/seo/head.ts`, where `tsc` and vitest reach it,
 * and the worker performs one string splice it is scanned for. The DOCUMENT
 * travels beside the markup because a test and `/internal/seo/diagnose` both
 * need the structured value and not a blob of HTML.
 *
 * What does NOT travel is the indexability REASON. This surface is public, and
 * a refusal spanning nine conditions gets one public answer — the reason is
 * served only from the operator surface, which reads the same `diagnoseSeoUrl`
 * call this handler projects it away from.
 *
 * ## `Cache-Control` is part of the contract
 *
 * A document costs a ranked comparison and a sitemap page costs an offset scan,
 * and both are asked for once per crawled URL. The headers here are what make
 * the edge answer most of that traffic without reaching the API at all.
 */

import type { Request, Response } from 'express';
import type {
  SeoSitemapCollection,
  SeoSitemapEntry,
  SeoSitemapIndexEntry,
} from '@mercaria/shared-types';
import { config } from '../config/index.js';
import { renderSeoHead } from '../services/seo/head.js';
import { renderApiRobotsTxt, renderRobotsTxt } from '../services/seo/robots.js';
import { resolveSeoUrl } from '../services/seo/seo.service.js';
import { readBrandDirectory, readStoreDirectory } from '../services/seo/directory.js';
import { readSecondHandForHandle } from '../services/seo/second-hand.js';
import { readPriceTracker } from '../services/seo/price-tracker.js';
import { readSitemapIndex, readSitemapPage } from '../services/seo/sitemap.service.js';
import { isSitemapCollection, renderSitemapIndex, renderUrlset } from '../services/seo/sitemap.js';
import { respondWithError } from '../lib/errors/error-codes.js';
import { log } from '../lib/logger.js';
import { ErrorCodes, sendError, sendSuccess } from '../utils/api-response.js';
import { routeParam } from '../utils/request.js';

/** The `Cache-Control` a document response carries. */
function documentCacheControl(): string {
  const maxAge = config.seo.documentCacheSeconds;
  return `public, max-age=${maxAge}, stale-while-revalidate=${maxAge * 10}`;
}

/** The `Cache-Control` a sitemap or `robots.txt` response carries. */
function sitemapCacheControl(): string {
  return `public, max-age=${config.seo.sitemapCacheSeconds}`;
}

/**
 * A LISTING sitemap page is cached for minutes, not an hour (SEO M6): a listing
 * that sells or is moderated must leave the sitemap quickly, and this deployment
 * cannot purge the edge, so a short lifetime is what "immediately" costs.
 */
function listingSitemapCacheControl(): string {
  return `public, max-age=${Math.min(config.seo.sitemapCacheSeconds, 300)}`;
}

/**
 * `GET /seo/resolve?path=…` — what the edge should do with one public URL.
 *
 * ALWAYS 200, whatever the outcome. The outcome is data the worker acts on: a
 * 404 here would make "this product does not exist" indistinguishable from "the
 * SEO service is down", and the worker's behaviour on those two must differ —
 * one is a 404 for the crawler, the other is the shell served unchanged.
 */
export async function resolveSeoDocumentHandler(req: Request, res: Response): Promise<void> {
  const { path } = req.query as { path: string };
  try {
    const url = new URL(path, config.web.origin);
    const resolution = await resolveSeoUrl({
      pathname: url.pathname,
      query: url.searchParams,
    });

    res.setHeader('Cache-Control', documentCacheControl());
    if (resolution.outcome === 'document') {
      // The body travels INSIDE the document (`bodyHtml`), so the client that
      // asks this route for its own metadata does not download it twice.
      sendSuccess(res, { ...resolution, head: renderSeoHead(resolution.document) });
      return;
    }
    sendSuccess(res, resolution);
  } catch (error) {
    respondWithError(res, error, 'Failed to resolve the URL');
  }
}

/**
 * `GET /seo/price-tracker` — the data behind `/price-tracker`.
 *
 * The same `readPriceTracker` the SEO document is composed from, so the screen
 * and the crawler's copy of the page cannot name different products.
 */
export async function seoPriceTrackerHandler(_req: Request, res: Response): Promise<void> {
  try {
    res.setHeader('Cache-Control', documentCacheControl());
    sendSuccess(res, await readPriceTracker());
  } catch (error) {
    respondWithError(res, error, 'Failed to read the price tracker');
  }
}

/** `GET /seo/directory/brands` — the data behind `/brands`. */
export async function seoBrandDirectoryHandler(_req: Request, res: Response): Promise<void> {
  try {
    res.setHeader('Cache-Control', documentCacheControl());
    sendSuccess(res, await readBrandDirectory());
  } catch (error) {
    respondWithError(res, error, 'Failed to read the brand directory');
  }
}

/** `GET /seo/directory/stores` — the data behind `/stores`. */
export async function seoStoreDirectoryHandler(_req: Request, res: Response): Promise<void> {
  try {
    res.setHeader('Cache-Control', documentCacheControl());
    sendSuccess(res, await readStoreDirectory());
  } catch (error) {
    respondWithError(res, error, 'Failed to read the shop directory');
  }
}

/**
 * `GET /seo/second-hand[?category=handle]` — the data behind `/second-hand` and
 * `/second-hand/:handle`: the SAME read the SEO document is composed from. An
 * unknown or withdrawn category answers 404, exactly as the page does.
 */
export async function seoSecondHandHandler(req: Request, res: Response): Promise<void> {
  try {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const read = await readSecondHandForHandle(category);
    if (read === undefined) {
      sendError(res, ErrorCodes.NOT_FOUND, 'Not found', 404);
      return;
    }
    res.setHeader('Cache-Control', documentCacheControl());
    sendSuccess(res, read);
  } catch (error) {
    respondWithError(res, error, 'Failed to read the second-hand listings');
  }
}

/**
 * How long a crawler is told to wait after a sitemap could not be generated.
 * Two minutes, the edge Worker's own figure (`RETRY_AFTER_SECONDS`).
 */
const SITEMAP_RETRY_AFTER_SECONDS = 120;

/**
 * A sitemap that could not be GENERATED — a database error, a timeout, anything
 * thrown — is a temporary condition, so it is ALWAYS a 503 with `Retry-After`.
 * Never a 404, whatever the error's own status says: a listed child that answers
 * 404 reads to a crawler as "this sitemap is gone", and a transient failure that
 * cached as one costs the catalogue its crawl until it expires. The only 404s a
 * sitemap route sends are for an address that is genuinely not one (an unknown
 * collection, a malformed file name, a page past the end).
 */
function sitemapUnavailable(res: Response): void {
  res.setHeader('Retry-After', String(SITEMAP_RETRY_AFTER_SECONDS));
  res.setHeader('Cache-Control', 'no-store');
  sendError(res, ErrorCodes.SERVICE_UNAVAILABLE, 'The sitemap is being generated', 503);
}

/** What the sitemap handlers read. A seam, so a failing generation is testable without a mock. */
export interface SitemapReaders {
  readonly readIndex: (origin: string) => Promise<SeoSitemapIndexEntry[]>;
  readonly readPage: (
    collection: SeoSitemapCollection,
    page: number,
    origin: string,
  ) => Promise<readonly SeoSitemapEntry[] | undefined>;
}

/** The two sitemap handlers over a pair of readers. */
export function createSitemapHandlers(readers: SitemapReaders) {
  /** `GET /seo/sitemap.xml` — the index over every collection. */
  async function seoSitemapIndexHandler(_req: Request, res: Response): Promise<void> {
    try {
      const entries = await readers.readIndex(config.web.origin);
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', sitemapCacheControl());
      res.status(200).send(renderSitemapIndex(entries));
    } catch (error) {
      // Logged: a sitemap that fails must say why, not only answer 503.
      log.general.error({ err: error }, '[seo] the sitemap index failed');
      sitemapUnavailable(res);
    }
  }

  /** `GET /seo/sitemaps/:collection/:file` — one page of one collection. */
  async function seoSitemapPageHandler(req: Request, res: Response): Promise<void> {
    const collection = routeParam(req, 'collection');
    const file = routeParam(req, 'file');
    try {
      if (!isSitemapCollection(collection)) {
        sendError(res, ErrorCodes.NOT_FOUND, 'Not found', 404);
        return;
      }
      // Exactly `<digits>.xml`. `Number.parseInt` would accept `3abc`, and two
      // spellings of one address make a crawler fetch the same rows twice.
      const match = /^(\d+)\.xml$/u.exec(file);
      if (match === null) {
        sendError(res, ErrorCodes.NOT_FOUND, 'Not found', 404);
        return;
      }

      const entries = await readers.readPage(
        collection,
        Number.parseInt(match[1], 10),
        config.web.origin,
      );
      if (entries === undefined) {
        // The ONLY way a well-formed sitemap address answers 404: the page is
        // past the end of the packed set, so it does not exist.
        sendError(res, ErrorCodes.NOT_FOUND, 'Not found', 404);
        return;
      }

      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader(
        'Cache-Control',
        collection === 'listings' ? listingSitemapCacheControl() : sitemapCacheControl(),
      );
      res.status(200).send(renderUrlset(entries));
    } catch (error) {
      log.general.error({ err: error, collection, file }, '[seo] a sitemap page failed');
      sitemapUnavailable(res);
    }
  }

  return { seoSitemapIndexHandler, seoSitemapPageHandler };
}

export const { seoSitemapIndexHandler, seoSitemapPageHandler } = createSitemapHandlers({
  readIndex: readSitemapIndex,
  readPage: readSitemapPage,
});

/** `GET /robots.txt` — the API host's own crawl rules. */
export function apiRobotsHandler(_req: Request, res: Response): void {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', sitemapCacheControl());
  res.status(200).send(renderApiRobotsTxt());
}

/** `GET /seo/robots.txt` — rendered from the ONE disallow list. */
export function seoRobotsHandler(_req: Request, res: Response): void {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', sitemapCacheControl());
  res.status(200).send(renderRobotsTxt(config.web.origin));
}
