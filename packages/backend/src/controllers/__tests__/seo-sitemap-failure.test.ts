/**
 * A sitemap that cannot be GENERATED is never a 404.
 *
 * A listed child that answers 404 reads to a crawler as "this sitemap is gone", and
 * the edge caches it. So generation failure — a database error, a timeout, a
 * `MercariaError` that carries a 404 of its own — is always a 503 with
 * `Retry-After`. The only 404s a sitemap route sends are for an address that is not
 * one: an unknown collection, a malformed file name, a page past the end.
 *
 * Runs the real handlers over fake readers and a recording response, so nothing is
 * mocked inside them (and the file runs under `bun test` as well as vitest).
 */

import { describe, expect, it } from 'vitest';
import type { Request, Response } from 'express';
import { createSitemapHandlers, type SitemapReaders } from '../seo.controller.js';
import { MercariaError } from '../../lib/errors/error-codes.js';

interface Recorded {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

function recordingResponse(): { res: Response; sent: Recorded } {
  const sent: Recorded = { status: 0, headers: {}, body: undefined };
  const res = {
    setHeader(name: string, value: string) {
      sent.headers[name.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      sent.status = code;
      return res;
    },
    json(body: unknown) {
      sent.body = body;
      return res;
    },
    send(body: unknown) {
      sent.body = body;
      return res;
    },
  } as unknown as Response;
  return { res, sent };
}

function pageRequest(collection: string, file: string): Request {
  return { params: { collection, file } } as unknown as Request;
}

const WORKING: SitemapReaders = {
  readIndex: async () => [
    { collection: 'products', page: 1, loc: 'https://mercaria.co/sitemaps/products/1.xml' },
  ],
  readPage: async (_collection, page) =>
    page === 1 ? [{ loc: 'https://mercaria.co/p/a-1' }] : undefined,
};

function failingWith(error: unknown): SitemapReaders {
  return {
    readIndex: async () => {
      throw error;
    },
    readPage: async () => {
      throw error;
    },
  };
}

/** Every kind of failure generation can throw — including one that claims to be a 404. */
const FAILURES: readonly [string, unknown][] = [
  ['an unexpected error', new Error('connection terminated')],
  ['a statement timeout', Object.assign(new Error('canceling statement'), { code: '57014' })],
  [
    'a MercariaError whose own status is 404',
    new MercariaError({ code: 'NOT_FOUND', message: 'a row went missing' }),
  ],
];

describe('a sitemap that cannot be generated answers 503 with Retry-After', () => {
  it.each(FAILURES)('the index, on %s', async (_label, error) => {
    const { seoSitemapIndexHandler } = createSitemapHandlers(failingWith(error));
    const { res, sent } = recordingResponse();
    await seoSitemapIndexHandler({} as Request, res);
    expect(sent.status).toBe(503);
    expect(Number(sent.headers['retry-after'])).toBeGreaterThan(0);
    expect(sent.headers['cache-control']).toBe('no-store');
  });

  it.each(FAILURES)('a child page, on %s', async (_label, error) => {
    const { seoSitemapPageHandler } = createSitemapHandlers(failingWith(error));
    const { res, sent } = recordingResponse();
    await seoSitemapPageHandler(pageRequest('products', '1.xml'), res);
    expect(sent.status).toBe(503);
    expect(Number(sent.headers['retry-after'])).toBeGreaterThan(0);
    expect(sent.headers['cache-control']).toBe('no-store');
  });
});

describe('a sitemap that was generated is served, and only a non-address is a 404', () => {
  const { seoSitemapIndexHandler, seoSitemapPageHandler } = createSitemapHandlers(WORKING);

  it('serves the index and a listed child', async () => {
    const index = recordingResponse();
    await seoSitemapIndexHandler({} as Request, index.res);
    expect(index.sent.status).toBe(200);
    expect(String(index.sent.body)).toContain('/sitemaps/products/1.xml');

    const child = recordingResponse();
    await seoSitemapPageHandler(pageRequest('products', '1.xml'), child.res);
    expect(child.sent.status).toBe(200);
    expect(String(child.sent.body)).toContain('<loc>https://mercaria.co/p/a-1</loc>');
  });

  it('answers 404 for a page past the end, an unknown collection and a malformed name', async () => {
    for (const [collection, file] of [
      ['products', '2.xml'],
      ['nonsense', '1.xml'],
      ['products', '1abc.xml'],
      ['products', '1.xml.gz'],
    ] as const) {
      const { res, sent } = recordingResponse();
      await seoSitemapPageHandler(pageRequest(collection, file), res);
      expect(sent.status, `${collection}/${file}`).toBe(404);
      expect(sent.headers['retry-after']).toBeUndefined();
    }
  });
});
