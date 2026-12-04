/**
 * What the storefront's Worker serves a reader that runs no JavaScript: which
 * paths are screens of the app, which of them are private, and the home page's
 * head and body. Imported by `_worker.js` and listed in `.assetsignore`.
 *
 * The home copy is English and static, like every other server-composed
 * document string (`services/seo`), and says only what the README and the
 * app's own strings already say. `public/llms.txt` and the home page's
 * `lastmod` in `public/sitemap.xml` follow it.
 */

/**
 * One pattern per screen file under `app/`; `:name` is one path segment.
 * `lib/__tests__/web-routes.test.ts` fails when this and `app/` differ, because
 * a screen missing here is served with status 404.
 */
export const APP_ROUTES = [
  '/',
  '/3d',
  '/3d/:slug',
  '/3d/game-assets',
  '/3d/printable',
  '/brands/:handle',
  '/cart',
  '/categories/:handle',
  '/categories/:handle/s/:signal',
  '/checkout',
  '/checkout/return',
  '/compare',
  '/creators/:slug',
  '/curations/:slug',
  '/deals',
  '/explore',
  '/families/:handle',
  '/guest-orders/claim',
  '/guest-orders/portal',
  '/guest-orders/recover',
  '/library',
  '/materials',
  '/materials-transport/:id',
  '/merchants/:idOrSlug',
  '/nearby',
  '/notifications',
  '/orders',
  '/orders/:id',
  '/orders/past',
  '/p/:handle',
  '/price-alerts',
  '/products/:id',
  '/profile',
  '/recently-viewed',
  '/referral-partner',
  '/saved',
  '/search',
  '/sell',
  '/sell/:draftId',
  '/sellers/:oxyUserId',
  '/settings',
  '/settings/addresses',
  '/settings/feedback',
  '/settings/general',
  '/settings/payments',
  '/shopping-agents',
  '/stores/:handle',
  '/supervised-shopping',
  '/supervised-shopping/checkout',
  '/thread',
  '/watchlists',
  '/watchlists/:watchlistId',
];

const ROUTE_MATCHERS = APP_ROUTES.map(
  (route) => new RegExp(`^${route.replace(/:[A-Za-z]+/g, '[^/]+')}/?$`),
);

/** Is this path a screen of the app? */
export function isAppRoute(pathname) {
  return pathname === '/' || ROUTE_MATCHERS.some((matcher) => matcher.test(pathname));
}

/** First path segments whose screens belong to one person or one purchase. */
const PRIVATE_SEGMENTS = new Set([
  'cart',
  'checkout',
  'guest-orders',
  'library',
  'materials',
  'materials-transport',
  'notifications',
  'orders',
  'price-alerts',
  'profile',
  'recently-viewed',
  'referral-partner',
  'saved',
  'sell',
  'settings',
  'shopping-agents',
  'supervised-shopping',
  'thread',
  'watchlists',
]);

export function isPrivatePath(pathname) {
  return PRIVATE_SEGMENTS.has(pathname.split('/')[1]);
}

const URL_HOME = 'https://mercaria.co/';
const TITLE = 'Mercaria — buy and sell new and secondhand items';
/** Also the client `<Head>` description in `app/(app)/index.tsx`. */
export const HOME_DESCRIPTION =
  'Buy and sell new and secondhand items from shops and people — one page per product, every seller compared.';
const IMAGE = 'https://mercaria.co/social-cover.jpg?v=973e885c1a';
const IMAGE_ALT =
  'A shopper browses food, electronics and a game controller around a blue shopping bag.';

const ORGANIZATION_ID = 'https://oxy.so/#organization';
const STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'Organization', '@id': ORGANIZATION_ID, name: 'Oxy', url: 'https://oxy.so' },
    {
      '@type': 'WebSite',
      name: 'Mercaria',
      url: URL_HOME,
      description: HOME_DESCRIPTION,
      publisher: { '@id': ORGANIZATION_ID },
    },
    {
      '@type': 'SoftwareApplication',
      name: 'Mercaria',
      url: URL_HOME,
      description: HOME_DESCRIPTION,
      applicationCategory: 'ShoppingApplication',
      operatingSystem: 'Web',
      publisher: { '@id': ORGANIZATION_ID },
    },
  ],
};

/**
 * The home page's head, spliced by `injectSeoHead`, which removes the shell's
 * own title and sharing tags first. `data-rh` lets the app's `<Head>` replace
 * the description instead of adding a second one.
 */
export const HOME_HEAD = [
  `<title>${TITLE}</title>`,
  `<meta data-rh="true" name="description" content="${HOME_DESCRIPTION}">`,
  `<link rel="canonical" href="${URL_HOME}">`,
  '<meta property="og:type" content="website">',
  '<meta property="og:site_name" content="Mercaria">',
  '<meta property="og:locale" content="en_US">',
  `<meta property="og:url" content="${URL_HOME}">`,
  `<meta property="og:title" content="${TITLE}">`,
  `<meta property="og:description" content="${HOME_DESCRIPTION}">`,
  `<meta property="og:image" content="${IMAGE}">`,
  '<meta property="og:image:type" content="image/jpeg">',
  '<meta property="og:image:width" content="1200">',
  '<meta property="og:image:height" content="630">',
  `<meta property="og:image:alt" content="${IMAGE_ALT}">`,
  '<meta name="twitter:card" content="summary_large_image">',
  `<meta name="twitter:title" content="${TITLE}">`,
  `<meta name="twitter:description" content="${HOME_DESCRIPTION}">`,
  `<meta name="twitter:image" content="${IMAGE}">`,
  `<meta name="twitter:image:alt" content="${IMAGE_ALT}">`,
  `<script type="application/ld+json">${JSON.stringify(STRUCTURED_DATA)}</script>`,
].join('');

const HOME_BODY = `<main id="seo-home" style="flex:1;overflow:auto;padding:24px;font-family:system-ui,sans-serif;line-height:1.5">
<h1>Mercaria: buy and sell new and secondhand items</h1>
<p>Mercaria is a buy and sell marketplace by Oxy. New items come from shops, secondhand items come from people, and one commerce backend is behind all of it.</p>
<h2>Shops and people in one place</h2>
<p>${HOME_DESCRIPTION}</p>
<p>Selling is not a bolted-on mode. A listing can be owned by a person or by a store, so a secondhand sale and a shop order run through the same catalogue, cart, checkout and refund paths.</p>
<h2>Shopping on the storefront</h2>
<p>The storefront is where you browse, search, fill a cart, check out and follow your orders. You can browse listings without signing in. There is no separate Mercaria account: signing in uses your Oxy account.</p>
<h2>For merchants</h2>
<p>The <a href="https://dashboard.mercaria.co">merchant dashboard</a> is the store admin for catalogue, inventory, discounts and reports. The <a href="https://pos.mercaria.co">point of sale</a> handles in-person sales through draft orders. The storefront, the dashboard and the point of sale are three separate apps that talk to the same API.</p>
<p><a href="https://oxy.so/company/transparency/policies/privacy">Privacy</a> · <a href="https://oxy.so/company/transparency/policies/terms-of-service">Terms</a></p>
</main>`;

/**
 * The service worker stores the response of `/` as the offline shell for every
 * address, so the block removes itself anywhere else.
 */
const HOME_GUARD =
  "<script>if(location.pathname!=='/')document.getElementById('seo-home').remove()</script>";

/** Put the home content inside `#root`, which React replaces when it mounts. */
export function injectHomeBody(html) {
  return html.replace('<div id="root"></div>', `<div id="root">${HOME_BODY}</div>${HOME_GUARD}`);
}
