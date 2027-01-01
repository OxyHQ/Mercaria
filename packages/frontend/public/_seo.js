/**
 * What the storefront's Worker serves a reader that runs no JavaScript: which
 * paths are screens of the app, which of them are private, and the home page's
 * head and body. Imported by `_worker.js` and listed in `.assetsignore`.
 *
 * The home copy is English and static, like every other server-composed
 * document string (`services/seo`), and says only what the README and the
 * app's own strings already say. The app draws the same questions, answers and
 * footer once it mounts (`components/shell/AboutMercaria.tsx`, `Footer.tsx`);
 * `lib/__tests__/web-routes.test.ts` fails when the two English copies differ.
 * `public/llms.txt` and the home page's `lastmod` in `public/sitemap.xml`
 * follow it.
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
  '/brands',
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
  '/notices/:reference',
  '/notifications',
  '/orders',
  '/orders/:id',
  '/orders/past',
  '/p/:handle',
  '/price-alerts',
  '/price-tracker',
  '/products/:id',
  '/profile',
  '/ranking',
  '/recently-viewed',
  '/referral-partner',
  '/saved',
  '/search',
  '/second-hand',
  '/second-hand/:handle',
  '/sell',
  '/sell/:draftId',
  '/sell/compliance',
  '/sell/statements',
  '/sell/tax',
  '/sellers/:oxyUserId',
  '/settings',
  '/settings/addresses',
  '/settings/feedback',
  '/settings/general',
  '/settings/payments',
  '/shopping-agents',
  '/stores',
  '/stores/:handle',
  '/supervised-shopping',
  '/supervised-shopping/checkout',
  '/terms/buyers',
  '/terms/price-tracker',
  '/terms/sellers',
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
  'notices',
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
const TITLE = 'Mercaria — compare prices, buy new and secondhand';
/** Also the client `<Head>` description in `app/(app)/index.tsx`. */
export const HOME_DESCRIPTION =
  'Buy and sell new and secondhand items from shops and people — one page per product, every seller compared.';
const IMAGE = 'https://mercaria.co/social-cover.jpg?v=973e885c1a';
const IMAGE_ALT =
  'A shopper browses food, electronics and a game controller around a blue shopping bag.';

/** The one-line definition `public/llms.txt` opens with. */
const PRODUCT_DESCRIPTION =
  'Mercaria is a buy and sell marketplace by Oxy. New items come from shops, secondhand items come from people, and one commerce backend is behind all of it.';

/** Oxy's node, identical on every Oxy product; everything else only refers to its `@id`. */
const OXY_ID = 'https://oxy.so/#organization';
const ORGANIZATION_ID = `${URL_HOME}#organization`;
const STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': OXY_ID,
      name: 'Oxy',
      legalName: 'Oxy Platforms, Inc.',
      url: 'https://oxy.so/',
    },
    {
      '@type': ['Organization', 'Brand'],
      '@id': ORGANIZATION_ID,
      name: 'Mercaria',
      alternateName: 'Mercaria by Oxy',
      url: URL_HOME,
      logo: {
        '@type': 'ImageObject',
        url: `${URL_HOME}icon-512.png`,
        width: 512,
        height: 512,
      },
      description: PRODUCT_DESCRIPTION,
      parentOrganization: { '@id': OXY_ID },
      sameAs: ['https://github.com/OxyHQ/Mercaria', 'https://oxy.so/apps/mercaria/'],
    },
    {
      '@type': 'WebSite',
      '@id': `${URL_HOME}#website`,
      name: 'Mercaria',
      url: URL_HOME,
      inLanguage: 'en',
      publisher: { '@id': ORGANIZATION_ID },
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${URL_HOME}#app`,
      name: 'Mercaria',
      url: URL_HOME,
      applicationCategory: 'ShoppingApplication',
      operatingSystem: 'Web',
      publisher: { '@id': OXY_ID },
      brand: { '@id': ORGANIZATION_ID },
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

const HOME_BODY = `<div id="seo-home" style="flex:1;flex-direction:column;overflow:auto;padding:24px;font-family:system-ui,sans-serif;line-height:1.5">
<main>
<h1>Mercaria: buy and sell new and secondhand items</h1>
<p>${HOME_DESCRIPTION} Browse without an account, and sign in with Oxy when you want to sell or follow an order.</p>
<h2>What is Mercaria?</h2>
<p>${PRODUCT_DESCRIPTION} Each product has one page, and the sellers of that product are compared on it, so you can weigh a new item from a shop against a secondhand one from a person in the same place.</p>
<h2>Who is Mercaria for?</h2>
<p>Mercaria is for people who want to buy something, people who want to sell something they own, and stores that sell new or secondhand stock. A listing can be owned by a person or by a store, so selling is not a bolted-on mode: a secondhand sale and a shop order run through the same catalogue, cart, checkout and refund paths.</p>
<h2>How does buying on Mercaria work?</h2>
<p>The storefront is where you browse, search, fill a cart, check out and follow your orders. You can browse listings and compare sellers without signing in. Categories group what is on sale, search looks across the catalogue, and a product page shows the offers for that product with the price and condition of each one. Signed in, you can also save items, keep watchlists and set price alerts.</p>
<h2>How do you sell something on Mercaria?</h2>
<p>To sell something you own, go to mercaria.co/sell and sign in. You can start from a product Mercaria already knows, or identify your item once, so you do not have to retype the brand, model or specifications. Those details describe the product. The condition of your item, what comes with it and the price are your own answers, and you can list at whatever price you choose.</p>
<h2>What tools do merchants get?</h2>
<p>Stores work with two more apps. The <a href="https://dashboard.mercaria.co">merchant dashboard</a> is the store admin for catalogue, inventory, discounts and reports. The <a href="https://pos.mercaria.co">point of sale</a> handles in-person sales through draft orders. Both talk to the same API as the storefront, so a shop runs its online and in-person sales from one place.</p>
<h2>Which platforms does Mercaria run on?</h2>
<p>The storefront, the merchant dashboard and the point of sale are three separate apps built with Expo. All three run in a web browser, at mercaria.co, dashboard.mercaria.co and pos.mercaria.co. Signed Android builds of the storefront and the point of sale are also published as APK files on the <a href="https://github.com/OxyHQ/Mercaria/releases">GitHub releases page</a>.</p>
<h2>Do you need a separate Mercaria account?</h2>
<p>No. There is no separate Mercaria account: signing in uses your Oxy account, the same one you use across Oxy's apps. Oxy handles the sign-in session, so Mercaria keeps no passwords of its own. You only need to sign in to do something tied to you, such as selling or following your orders.</p>
<h2>Where is the Mercaria source code?</h2>
<p>The code is public in the <a href="https://github.com/OxyHQ/Mercaria">OxyHQ/Mercaria repository on GitHub</a> and is source-available under the Breathe License 1.0. Developers can read products, stores and collections through Mercaria's public read API, and the @mercaria.co/sdk package is the supported client for it.</p>
</main>
<footer>
<p>Mercaria is made by <a href="https://oxy.so/">Oxy</a>.</p>
<p><a href="https://oxy.so/transparency/legal/privacy/">Privacy</a> · <a href="https://oxy.so/transparency/legal/health-privacy/">Consumer Health Data Privacy</a> · <a href="https://oxy.so/transparency/legal/terms/">Terms</a> · <a href="/terms/buyers">Buyer Terms</a> · <a href="/terms/sellers">Seller Terms</a> · <a href="/terms/price-tracker">Price Tracker Notice</a> · <a href="/ranking">How ranking works</a> · <a href="mailto:legal@oxy.so">Remove my store</a> · <a href="https://github.com/OxyHQ/Mercaria">Source code</a> · <a href="https://mention.org/">Mention</a></p>
</footer>
</div>`;

/**
 * The service worker stores the response of `/` as the offline shell for every
 * address, so the block removes itself anywhere else.
 */
const HOME_GUARD =
  "<script>if(location.pathname!=='/')document.querySelectorAll('#seo-home,#seo-content').forEach(function(n){n.remove()})</script>";

/**
 * Put the home content inside `#root`, which React replaces when it mounts.
 *
 * `links` is the API's crawlable-links block (`SeoVisibleFacts.sectionsOnly`):
 * every top-level category, the hubs and a selection of real products, as plain
 * `<a href>`. It sits beside the static copy and is hidden and shown by the same
 * rule, so a reader without JavaScript gets both and one with it gets the app.
 */
export function injectHomeBody(html, links = '') {
  return html.replace(
    '<div id="root"></div>',
    () => `<div id="root">${HOME_BODY}${links}</div>${HOME_GUARD}`,
  );
}

/**
 * Public pages that are not private but carry `noindex` by default: a private
 * seller's profile (SEO M4) is only ever indexed by an explicit decision, and
 * the page stays crawlable so a crawler can read the directive.
 */
const NOINDEX_SEGMENTS = new Set(['sellers']);

export function isNoindexPath(pathname) {
  return NOINDEX_SEGMENTS.has(pathname.split('/')[1]);
}
