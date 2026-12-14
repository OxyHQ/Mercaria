/**
 * `robots.txt` — TWO artefacts, ONE list (#75 sitemap rule 4).
 *
 * The API renders the served file from `SEO_ROBOTS_DISALLOWED_PATHS`; the
 * storefront ships a STATIC copy for the `SEO_ROUTES_ENABLED=false` state,
 * because that is what a crawler gets when the worker's proxy cannot answer.
 * Two files is one more than anybody wants, and the answer is not to delete one
 * but to gate them — this file parses the static asset and fails the build when
 * its `Disallow` set differs from the rendered one.
 *
 * `~/Oxy/AGENTS.md` names the class of bug: `docs/`, comments and static
 * artefacts are where a wrong statement survives forever, because nothing
 * recomputes them.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEO_ROBOTS_DISALLOWED_PATHS } from '@mercaria/shared-types';
import { renderApiRobotsTxt, renderRobotsTxt } from '../robots.js';

const SRC_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const STATIC_ROBOTS = join(SRC_ROOT, '..', '..', 'frontend', 'public', 'robots.txt');
const ORIGIN = 'https://mercaria.co';

/**
 * The `Disallow` paths one `robots.txt` states for the `*` user agent.
 *
 * Parsed rather than grepped: a file with a `Disallow: /` under a scraper's
 * name and an open `*` group means the opposite of a file with them swapped,
 * and a flat grep for `Disallow:` cannot tell the two apart.
 */
function disallowedForEveryone(source: string): string[] {
  const paths: string[] = [];
  let inWildcardGroup = false;
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const agent = /^user-agent:\s*(.+)$/i.exec(line);
    if (agent) {
      inWildcardGroup = (agent[1] ?? '').trim() === '*';
      continue;
    }
    const disallow = /^disallow:\s*(.*)$/i.exec(line);
    if (disallow && inWildcardGroup) paths.push((disallow[1] ?? '').trim());
  }
  return paths;
}

describe('the two artefacts agree', () => {
  it('the static asset states exactly the shared disallow list', () => {
    const source = readFileSync(STATIC_ROBOTS, 'utf8');
    // Vacuity floor: an empty or unparsed file must fail here rather than make
    // the comparison below pass against two empty lists.
    expect(source.length).toBeGreaterThan(200);
    expect(SEO_ROBOTS_DISALLOWED_PATHS.length).toBeGreaterThanOrEqual(10);

    expect(disallowedForEveryone(source)).toEqual([...SEO_ROBOTS_DISALLOWED_PATHS]);
  });

  it('the rendered file states exactly the shared disallow list', () => {
    expect(disallowedForEveryone(renderRobotsTxt(ORIGIN))).toEqual([
      ...SEO_ROBOTS_DISALLOWED_PATHS,
    ]);
  });

  it('state the same rules, line for line', () => {
    const rules = (source: string) =>
      source.split('\n').filter((line) => line !== '' && !line.startsWith('#'));
    const served = rules(renderRobotsTxt(ORIGIN));
    expect(served.length).toBeGreaterThan(50);
    expect(rules(readFileSync(STATIC_ROBOTS, 'utf8'))).toEqual(served);
  });

  it('refuse the training crawlers and allow Google-Extended, once', () => {
    for (const source of [readFileSync(STATIC_ROBOTS, 'utf8'), renderRobotsTxt(ORIGIN)]) {
      for (const agent of ['GPTBot', 'ClaudeBot', 'CCBot', 'Applebot-Extended', 'Bytespider']) {
        expect(source).toContain(`\nUser-agent: ${agent}\nDisallow: /\n`);
      }
      expect(source).toContain('\n\nUser-agent: Google-Extended\nAllow: /\n\n');
      expect(source.match(/User-agent: Google-Extended/gu)).toHaveLength(1);
    }
  });

  it('name neither Baidu nor Petal, so both follow the `*` group', () => {
    for (const source of [readFileSync(STATIC_ROBOTS, 'utf8'), renderRobotsTxt(ORIGIN)]) {
      expect(source).not.toMatch(/baiduspider|petalbot/iu);
    }
  });

  it('state one `*` group, carrying the content signal', () => {
    for (const source of [readFileSync(STATIC_ROBOTS, 'utf8'), renderRobotsTxt(ORIGIN)]) {
      expect(source.match(/^User-agent: \*$/gmu)).toHaveLength(1);
      expect(source).toContain(
        'User-agent: *\nContent-Signal: search=yes,ai-train=no,use=reference\nAllow: /\n',
      );
    }
  });

  it('the parser actually parses — the mutation self-test', () => {
    // A `Disallow` under another agent must NOT be read as a wildcard rule; a
    // parser that missed the grouping would report the scrapers' `/` here and
    // the comparison above would be measuring the wrong thing.
    expect(
      disallowedForEveryone('User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nDisallow: /cart\n'),
    ).toEqual(['/cart']);
    expect(disallowedForEveryone('User-agent: *\nAllow: /\n')).toEqual([]);
  });
});

describe('the API host', () => {
  const served = renderApiRobotsTxt();

  it('states the storefront’s policy without the storefront’s paths', () => {
    const storefront = renderRobotsTxt(ORIGIN);
    const policy = storefront
      .slice(0, storefront.indexOf('# Commercial SEO scrapers'))
      .split('\n')
      .filter((line) => !line.startsWith('Disallow: /') || line === 'Disallow: /');
    expect(served).toBe(policy.slice(0, -1).join('\n'));
    expect(disallowedForEveryone(served)).toEqual([]);
    expect(served).not.toContain('Sitemap:');
  });

  it('allows Google-Extended, refuses GPTBot and names neither Baidu nor Petal', () => {
    expect(served).toContain(
      'User-agent: *\nContent-Signal: search=yes,ai-train=no,use=reference\nAllow: /\n',
    );
    expect(served).toContain('\nUser-agent: Google-Extended\nAllow: /\n');
    expect(served).toContain('\nUser-agent: GPTBot\nDisallow: /\n');
    expect(served).not.toMatch(/baiduspider|petalbot/iu);
  });
});

describe('the rendered file', () => {
  const rendered = renderRobotsTxt(ORIGIN);

  it('refuses the commercial scrapers outright', () => {
    expect(rendered).toMatch(/User-agent: AhrefsBot[\s\S]*?Disallow: \/\n/u);
  });

  it('names one absolute sitemap URL', () => {
    const sitemaps = [...rendered.matchAll(/^Sitemap:\s*(.+)$/gmu)].map((match) => match[1]);
    expect(sitemaps).toEqual(['https://mercaria.co/sitemap.xml']);
  });

  it('keeps the affiliate redirect and the operator surface out', () => {
    // #75 sitemap rule 5: a crawler following `/out/` spends Mercaria's crawl
    // budget on somebody else's site and books an affiliate click nobody made.
    expect(SEO_ROBOTS_DISALLOWED_PATHS).toContain('/out/');
    expect(SEO_ROBOTS_DISALLOWED_PATHS).toContain('/internal/');
    expect(SEO_ROBOTS_DISALLOWED_PATHS).toContain('/search');
  });

  it('never disallows a route the sitemap advertises', () => {
    // The contradiction that costs a crawl budget: a URL in a sitemap that
    // `robots.txt` forbids fetching.
    for (const path of SEO_ROBOTS_DISALLOWED_PATHS) {
      expect(['/p/', '/products/', '/stores/', '/brands/', '/merchants/']).not.toContain(path);
    }
  });
});
