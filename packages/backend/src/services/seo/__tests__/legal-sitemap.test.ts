/**
 * The static legal pages the `static` sitemap lists (`STATIC_LEGAL_PATHS`), gated against the
 * real storefront.
 *
 * The list is hand-maintained and lives in a different package from the screens and from the
 * Worker's route list, so the three drift silently: a path listed in the sitemap whose screen was
 * removed (or that the Worker answers 404) is a URL a crawler is told to index and then cannot
 * read. Each direction is asserted here, against the files, not against a copy of them.
 */

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATIC_LEGAL_PATHS } from '../sitemap.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../../../..');
const FRONTEND = join(REPO_ROOT, 'packages/frontend');

describe('the static legal sitemap paths', () => {
  it('are exactly the Buyer Terms and the Seller Terms', () => {
    expect([...STATIC_LEGAL_PATHS]).toEqual(['/terms/buyers', '/terms/sellers']);
  });

  it.each(STATIC_LEGAL_PATHS)('%s has a screen that sets that same canonical', (path) => {
    const screen = join(FRONTEND, 'app/(app)', `${path}.tsx`);
    expect(existsSync(screen), `${screen} is missing`).toBe(true);
    expect(readFileSync(screen, 'utf8')).toContain(`path="${path}"`);
    // The page builds its canonical as `https://mercaria.co${path}`: the origin the sitemap uses.
    expect(readFileSync(join(FRONTEND, 'components/legal/LegalDocumentPage.tsx'), 'utf8')).toMatch(
      /href=\{`https:\/\/mercaria\.co\$\{path\}`\}/,
    );
  });

  it.each(STATIC_LEGAL_PATHS)('%s is a route the Worker serves, not a 404', async (path) => {
    const worker = (await import(/* @vite-ignore */ join(FRONTEND, 'public/_seo.js'))) as {
      isAppRoute: (pathname: string) => boolean;
    };
    expect(worker.isAppRoute(path)).toBe(true);
  });
});
