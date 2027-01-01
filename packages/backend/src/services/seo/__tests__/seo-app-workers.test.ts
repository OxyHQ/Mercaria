/**
 * The dashboard and POS Workers send `X-Robots-Tag: noindex` on every document
 * (SEO M5), while robots.txt keeps the crawl allowed so the directive is read.
 * Runs each Worker's own `fetch` over a stubbed asset pipeline.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import dashboardWorker from '../../../../../dashboard/public/_worker.js';
import posWorker from '../../../../../pos/public/_worker.js';

const PACKAGES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');

function env(contentType: string) {
  return {
    ASSETS: {
      fetch: async () =>
        new Response('<html></html>', { status: 200, headers: { 'content-type': contentType } }),
    },
  };
}

describe.each([
  ['dashboard', dashboardWorker],
  ['pos', posWorker],
])('%s', (name, worker) => {
  it('says noindex on a document, at the root and on an inner screen', async () => {
    for (const path of ['/', '/orders/123']) {
      const response = await worker.fetch(
        new Request(`https://${name}.mercaria.co${path}`, { headers: { accept: 'text/html' } }),
        env('text/html'),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('x-robots-tag')).toBe('noindex');
    }
  });

  it('does not put the header on a static asset', async () => {
    const response = await worker.fetch(
      new Request(`https://${name}.mercaria.co/_expo/static/js/web/app.js`),
      env('application/javascript'),
    );
    expect(response.headers.get('x-robots-tag')).toBeNull();
  });

  it('still ALLOWS crawling in robots.txt, so the directive can be read', () => {
    const robots = readFileSync(join(PACKAGES, name, 'public', 'robots.txt'), 'utf8');
    expect(robots).toMatch(/^Allow: \/$/mu);
    // `Disallow: /` appears for the scraper bots only, never for Googlebot.
    const googleBlock = robots.split('# Block aggressive scraping bots')[0] ?? '';
    expect(googleBlock).not.toMatch(/^Disallow: \/\s*$/mu);
  });
});
