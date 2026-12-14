/**
 * `robots.txt` (#75 sitemap rules 4 and 5) — rendered from ONE list.
 *
 * ## Two artefacts, one authority
 *
 * The served file is composed here from `SEO_ROBOTS_DISALLOWED_PATHS`. The
 * storefront also ships a STATIC `public/robots.txt`, which is what a browser
 * gets when `SEO_ROUTES_ENABLED` is off and the worker's lookup fails — the
 * flag-off floor. Two files is one more than anybody wants, and the answer is
 * not to delete one but to gate them: `seo-robots.test.ts` reads the static
 * asset and fails when its `Disallow` set differs from this module's, so they
 * cannot drift.
 *
 * ## The crawler policy is stated here, not by Cloudflare
 *
 * This file carries the Content-Signal notice and the training-crawler groups
 * that Cloudflare's managed `robots.txt` used to prepend on the `mercaria.co`
 * zone. The managed block cannot be edited per bot, so the policy is owned here
 * and the zone's managed `robots.txt` is turned off. The list no longer updates
 * itself: a new training crawler is added by hand.
 *
 * ## What is disallowed, and why each one
 *
 * The list itself is in `@mercaria/shared-types` with a reason beside every
 * entry. The three that matter most:
 *
 *  - **`/out/`** — #37's affiliate redirect. A crawler following one spends
 *    Mercaria's crawl budget on somebody else's site and books an affiliate
 *    click nobody made. #75 sitemap rule 5 asks that affiliate links be marked
 *    per current guidance; `Disallow` plus `rel="sponsored nofollow"` on the
 *    link itself is that guidance, and the second half is #37's to add when the
 *    route exists — there is no outbound link on any page today.
 *  - **`/search`** — internal search results. Infinite, thin, and a duplicate
 *    of the browse pages by construction.
 *  - **`/internal/`** — operator surfaces. Behind an allow-list already; a
 *    crawler has no business learning that they exist.
 *
 * ## `Disallow` is not `noindex`
 *
 * A disallowed URL can still be indexed from an external link, without its
 * content. That is acceptable for the funnel and the operator paths — nobody
 * links to them — and it is the reason the indexability policy exists
 * separately: the pages that must not be indexed say so in their own `<head>`,
 * which requires the crawler to be ALLOWED to fetch them.
 */

import { SEO_ROBOTS_DISALLOWED_PATHS } from '@mercaria/shared-types';

/** The notice that gives the `Content-Signal` line its meaning (contentsignals.org). */
const CONTENT_SIGNALS_NOTICE: readonly string[] = [
  '# As a condition of accessing this website, you agree to abide by the following',
  '# content signals:',
  '',
  '# (a)  If a Content-Signal = yes, you may collect content for the corresponding',
  '#      use.',
  '# (b)  If a Content-Signal = no, you may not collect content for the',
  '#      corresponding use.',
  '# (c)  If the website operator does not include a Content-Signal for a',
  '#      corresponding use, the website operator neither grants nor restricts',
  '#      permission via Content-Signal with respect to the corresponding use.',
  '',
  '# The content signals and their meanings are:',
  '',
  '# search:   building a search index and providing search results (e.g., returning',
  "#           hyperlinks and short excerpts from your website's contents). Search does not",
  '#           include providing AI-generated search summaries.',
  '# ai-input: inputting content into one or more AI models (e.g., retrieval',
  '#           augmented generation, grounding, or other real-time taking of content for',
  '#           generative AI search answers).',
  '# ai-train: training or fine-tuning AI models.',
  '# use:      how AI systems may consume the content (immediate, reference, or full).',
  '',
  '# ANY RESTRICTIONS EXPRESSED VIA CONTENT SIGNALS ARE EXPRESS RESERVATIONS OF',
  '# RIGHTS UNDER ARTICLE 4 OF THE EUROPEAN UNION DIRECTIVE 2019/790 ON COPYRIGHT',
  '# AND RELATED RIGHTS IN THE DIGITAL SINGLE MARKET.',
];

const CONTENT_SIGNAL = 'search=yes,ai-train=no,use=reference';

/**
 * Crawlers that collect model training data, one inner list per group. Search
 * and user-triggered fetchers (Googlebot, Baiduspider, PetalBot, ChatGPT-User,
 * Claude-User, Perplexity-User) are not named, so they follow the `*` group.
 */
const TRAINING_CRAWLER_GROUPS: readonly (readonly string[])[] = [
  ['Amazonbot'],
  ['Applebot-Extended'],
  ['Bytespider'],
  ['CCBot'],
  ['ClaudeBot'],
  ['Diffbot'],
  ['Google-Extended'],
  ['GPTBot'],
  ['omgili'],
  ['anthropic-ai'],
  ['Claude-Web'],
  ['cohere-ai'],
  ['MistralAI-Training'],
  ['meta-externalagent'],
  ['GoogleOther'],
  ['AwarioSmartBot', 'AwarioRssBot'],
  ['Google-CloudVertexBot'],
  ['QualifiedBot'],
  ['Cotoyogi'],
  ['ICC-Crawler'],
  ['atlassian-bot'],
  ['FishBot'],
  ['BorderxBot'],
  ['NavuBot'],
  ['SemrushBot-SWA'],
  ['WARDBot'],
  ['magpie-crawler'],
  ['KimiBot'],
  ['CitibotSiteCrawler'],
];

/**
 * Training crawlers allowed by name (owner decision, 2026-12-14).
 * `Google-Extended` is a token rather than a fetcher: it decides whether what
 * Googlebot already crawled may ground and train Gemini.
 */
const ALLOWED_TRAINING_USER_AGENTS: ReadonlySet<string> = new Set(['Google-Extended']);

/**
 * Crawlers Mercaria refuses outright.
 *
 * Commercial SEO scrapers, not search engines: they crawl aggressively, index
 * nothing a shopper will ever see, and their traffic is indistinguishable from
 * a competitor mirroring the catalogue.
 */
const REFUSED_USER_AGENTS: readonly string[] = [
  'AhrefsBot',
  'SemrushBot',
  'MJ12bot',
  'DotBot',
  'BLEXBot',
];

/**
 * The crawler policy every Mercaria host states: the content signal, the `*`
 * group and the training-crawler groups. One function, so the storefront and the
 * API cannot say different things. Ends with a blank line.
 */
function crawlerPolicyLines(disallowedPaths: readonly string[]): string[] {
  const lines: string[] = [
    ...CONTENT_SIGNALS_NOTICE,
    '',
    'User-agent: *',
    `Content-Signal: ${CONTENT_SIGNAL}`,
    'Allow: /',
  ];
  for (const path of disallowedPaths) lines.push(`Disallow: ${path}`);
  lines.push('');

  lines.push('# Training crawlers');
  for (const group of TRAINING_CRAWLER_GROUPS) {
    for (const agent of group) lines.push(`User-agent: ${agent}`);
    const allowed = group.every((agent) => ALLOWED_TRAINING_USER_AGENTS.has(agent));
    lines.push(allowed ? 'Allow: /' : 'Disallow: /', '');
  }

  return lines;
}

/**
 * Render the storefront's `robots.txt`.
 *
 * `origin` is the public web origin — the `Sitemap:` line must be an absolute
 * URL, and it is the only place in the file one appears.
 */
export function renderRobotsTxt(origin: string): string {
  const lines = crawlerPolicyLines(SEO_ROBOTS_DISALLOWED_PATHS);

  lines.push('# Commercial SEO scrapers');
  for (const agent of REFUSED_USER_AGENTS) lines.push(`User-agent: ${agent}`);
  lines.push('Disallow: /', '');

  lines.push(`Sitemap: ${new URL('/sitemap.xml', origin).toString()}`);
  lines.push('');
  return lines.join('\n');
}

/**
 * Render `api.mercaria.co/robots.txt`: the crawler policy alone. The storefront's
 * paths, scraper list and sitemap describe pages this host does not serve.
 */
export function renderApiRobotsTxt(): string {
  return crawlerPolicyLines([]).join('\n');
}
