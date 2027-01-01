/**
 * Rate limiting.
 *
 * Wraps the SDK's `createOxyRateLimit` (per-user for authenticated callers,
 * per-IP for anonymous) with a Redis-backed store when `REDIS_URL` is set, so
 * limits are shared across all ECS tasks behind the ALB. Without Redis it falls
 * back to the SDK's in-memory store (per-instance).
 *
 * The Redis key prefix IS the scope name, so **one request must never pass
 * through two limiters on the same scope** — both increment one key and the
 * effective budget is halved (`ERR_ERL_DOUBLE_COUNT`). The cause is re-using a
 * SCOPE, not sharing a Redis client: `app.ts` mounts `general` above every
 * route, so a router naming `general` again is the whole of it. Twelve did.
 * Measured on the real chain against a real Redis — `/me` consumed 2 per
 * request where `/cart` and `/rates` consumed 1, so an anonymous caller had 300
 * of the intended 600.
 *
 * It needs Redis to exist at all: without `REDIS_URL` each limiter builds its
 * OWN MemoryStore and consumption is 1, so the defect is absent from every
 * local run and every test and present in production. express-rate-limit's
 * validator does fire, in `production` as well as `test`, but as a
 * `console.error` that does not fail the request.
 * `lib/__tests__/rate-limit-scope-census.test.ts` is the gate.
 */

import type { Request, RequestHandler, Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { createOxyRateLimit, type OxyRateLimitOptions } from '@oxy.so/core/server';
import { mercariaErrorBody, type MercariaErrorBody } from '@mercaria/contracts';
import { oxyClient } from '../middleware/auth.js';
import { actorRateKey } from '../services/commerce-actor.js';
import { getRedisClient } from './redis.js';
import { log } from './logger.js';

export type RateLimitScope =
  | 'general'
  | 'feedback'
  | 'listings'
  | 'feed'
  // The discovery surface — explore, category and deals pages, plus a
  // paginated signal route (#367 discovery epic). Its own bucket
  // (`rl:discovery:`) rather than sharing `'feed'`: this is three pages plus a
  // paginated read, and sharing the home feed's budget would let a crawler
  // working `/discovery/feed?scope=deals` exhaust the home feed's allowance
  // for everyone.
  | 'discovery'
  | 'stores'
  // The PUBLIC P2P seller profile (#92, privacy rule 5). Its own bucket
  // (`rl:sellers:`) rather than sharing `'stores'`, because the risk is
  // different in kind: this route is keyed on an Oxy ACCOUNT ID, so an
  // unmetered surface is a way to walk the id space and learn which Oxy
  // accounts sell here and what they sell. Sharing the shop page's budget would
  // mean a crawler either exhausts shopping for everyone or is not bounded.
  | 'sellers'
  // Nearby discovery (#93). Its own bucket (`rl:nearby:`) rather than sharing
  // `'listings'`, because the abuse is a different shape: the route is keyed on
  // a POSITION, so an unmetered surface is a way to sweep a grid of coordinates
  // and enumerate a merchant's whole branch network and its stock levels.
  // Sharing the catalogue budget would mean a crawler either exhausts shopping
  // for everyone or is not bounded at all.
  | 'nearby'
  | 'cart'
  | 'checkout'
  | 'orders'
  | 'reviews'
  | 'admin'
  | 'search'
  | 'rates'
  | 'channels'
  | 'reports'
  // Notice and action (DSA Art. 16) accepts ANONYMOUS writes, so it has its own bucket
  // (`rl:notices:`) and a tight one: sharing `reports` would let a flood here exhaust
  // signed-in reporters' budget, or the reverse.
  | 'notices'
  | 'payments'
  // ADR 0003 D3/T10: guest-session ISSUANCE has its own bucket
  // (`rl:guest-issue:`) — per IP, since the caller is anonymous by definition
  // — so a farmer exhausts this budget, not the general one.
  | 'guest-issue'
  // The rest of the guest-session surface (inspect/rotate/revoke).
  | 'guest'
  // Guest order RECOVERY (#108 recovery rule 2) — the NETWORK axis of the three
  // the issue names, and the only one a per-IP bucket can serve. Its own bucket
  // (`rl:guest-recover:`) and a tight one: the endpoint always answers 202, so
  // there is no failure a legitimate client retries, and the two durable axes
  // (per inbox, per order reference) live in Postgres because "how often has
  // THIS INBOX been asked for, across every ECS task" is not a question a
  // per-process counter can answer.
  | 'guest-recover'
  // The authenticated guest PORTAL — the exchange, the reads and the two
  // mutations. Separate from `'guest'` because the credentials are different
  // and so is the risk: a portal token reaches a placed order's detail, while a
  // guest session reaches a cart.
  | 'guest-portal'
  // Claiming a checkout group into an Oxy account (#109). Its own bucket
  // (`rl:guest-claim:`) and a small one: a claim is a once-per-group act
  // requiring BOTH a verified Oxy session and a verified portal credential, so
  // a caller hammering it is retrying a refusal or probing for a group somebody
  // else holds — and neither should spend the budget the portal's ordinary
  // reads need.
  | 'guest-claim'
  // Buyer post-purchase requests — cancellations, returns and support (#110).
  // Its own bucket (`rl:buyer-requests:`) rather than sharing `'guest-portal'`,
  // because the two are reached by the same credential and exhausting one must
  // not lock somebody out of the other: a person who filed three cancellations
  // in a minute should still be able to READ the order they are worried about.
  | 'buyer-requests'
  // Merchant claiming (#83, security control 1) — the NETWORK axis of the four
  // the issue names. Its own bucket (`rl:merchant-claims:`) so a claim-farming
  // burst exhausts this budget and not the general one; the per-user,
  // per-merchant and per-domain axes are durable counts in Postgres, because
  // "how often may this DOMAIN be challenged, across every claimant and every
  // ECS task" is not a question a per-IP bucket can answer.
  | 'merchant-claims'
  // The guest→Oxy cart merge (#104). Its own bucket, and a small one: a merge
  // is a once-per-session act, so a caller hammering it is retrying a failure
  // or probing, and neither should share the ordinary cart budget.
  | 'cart-merge'
  // Client analytics ingestion (#77). Its own bucket (`rl:analytics-ingest:`)
  // and deliberately a GENEROUS one: an impression batch is the highest-volume
  // legitimate request this API takes, and metering it on the general budget
  // would make a shopper who scrolls a long results page spend the allowance
  // they need to check out with. Nothing behind it writes commerce state, and
  // the handler refuses every server-only event type before any database
  // access, so the budget bounds cost rather than risk.
  | 'analytics-ingest'
  // The merchant product-feed surface (#63 security 7). Its own bucket
  // (`rl:feed-import:`) so a merchant iterating on a mapping does not spend the
  // allowance they need to run their shop.
  | 'feed-import'
  // The two feed routes that FETCH — preview, validate, upload and sync — on a
  // much smaller budget (`rl:feed-import-fetch:`). Each causes an outbound
  // request to a host the MERCHANT chose, so an unmetered surface is a way to
  // make Mercaria hammer a third party, or to make it download a gigabyte on
  // demand, repeatedly.
  | 'feed-import-fetch'
  // A merchant's own competitiveness analysis (#82). Its own bucket
  // (`rl:merchant-competitiveness:`) because the COST profile is unlike anything
  // else here: one request examines a page of the merchant's own subjects, and
  // each subject costs a comparison read plus a price-history derivation. Sharing
  // the `'admin'` budget would let a merchant refreshing a dashboard exhaust the
  // allowance they need to run their shop.
  | 'merchantCompetitiveness'
  // A NATIVE store's competitive price analytics (#89's paid tool,
  // `/admin/stores/:storeId/price-analytics`). Its own bucket for the reason
  // `merchantCompetitiveness` has one: an overview costs a comparison read per
  // listing (up to 200), and sharing `'admin'` would let a merchant refreshing
  // the report exhaust the allowance they need to run their shop.
  | 'storePriceAnalytics'
  // Natural-language intent parsing (#95 safety rule 8). Its own bucket
  // (`rl:search-intent:`) and a small one, because a parse is the one read on
  // this API that may call an outbound MODEL: sharing the `'listings'` budget
  // would let a parse flood exhaust the allowance a shopper needs to browse,
  // and would make the model's cost bounded by the number that bounds a
  // category page. Keyed on the ACTOR, so a guest is bucketed per SESSION
  // rather than per IP — one NAT is not one shopper.
  | 'search-intent'
  // The public routing and SEO surface (#75). Its own bucket (`rl:seo:`) and a
  // GENEROUS one, for the reason `analytics-ingest` has its own: the caller is
  // the Cloudflare Worker on behalf of a crawler, one request per page view,
  // and metering it on the general budget would make a crawl spend the
  // allowance shoppers need. Everything behind it is a public read that writes
  // nothing, so the budget bounds cost rather than risk.
  | 'seo'
  // Merchant demand analytics (#86). Its own bucket (`rl:merchant-demand:`) for
  // two reasons at once: a read builds a reporting SNAPSHOT when there is none
  // for the window, which is several aggregate scans rather than an indexed
  // lookup, and the PREVIEW half is unauthenticated and keyed on a merchant id,
  // so an unmetered surface is a way to walk the merchant id space and learn
  // roughly how much demand Mercaria carries for each of them.
  | 'merchant-demand'
  // The public referral redirect (#143). Its own bucket (`rl:referral-redirect:`)
  // and deliberately a GENEROUS one, for the reason `seo` has its own: a
  // partner's link is pasted into a feed and fetched by every unfurler that
  // sees it, then followed by everybody who clicks, and metering that on the
  // general budget would make one popular post spend the allowance shoppers
  // need. Nothing behind it writes commerce state — the heaviest write is one
  // click counter — and the click CEILING on the link row is the bound that
  // actually protects a partner's campaign, which a per-IP limiter cannot be.
  | 'referral-redirect'
  // Binding carried evidence or a typed code (#143). Keyed on the ACTOR rather
  // than the IP, so a guest is bucketed per SESSION — and a much smaller
  // budget than the redirect, because #143 code rule 5 asks for repeated code
  // guessing and enumeration to be prevented, and a code is a short string
  // somebody can iterate. Separate from the redirect so a crawl storm cannot
  // exhaust the allowance a real buyer needs to type the code they were given.
  | 'referral-bind'
  // The referral PARTNER enrollment surface (#146 increment 2). Its own bucket
  // because the traffic shape is nothing like either of the two above: an
  // authenticated account writing to its OWN enrollment, a handful of times
  // ever. Sharing `referral-bind` would meter a partner filling in a form
  // against the allowance shoppers need to redeem codes, and — the direction
  // that matters — would let a scripted enrollment loop exhaust that allowance
  // for everybody. Nothing here is enumerable: every route resolves its subject
  // from the credential or from `req.store`, so there is no id to iterate.
  | 'referral-partner'
  // The affiliate outbound redirect (#67). Its own bucket (`rl:outbound:`)
  // rather than the catalogue's, because the abuse is a different shape: an
  // unmetered redirect is a way to spend a merchant's affiliate call quota and
  // to fill the click table, so sharing `listings` would mean a crawler either
  // exhausts shopping for everyone or is not bounded at all. Generous for the
  // `referral-redirect` reason — one shared product page is unfurled and
  // clicked in bursts by real people — and the real bound on a poisoned link is
  // the destination allow-list, which a limiter cannot be.
  | 'outbound'
  // The PUBLIC integration surface (#1017, `/public/v1`). Its own bucket
  // (`rl:public-api:`) rather than sharing `'listings'` or `'stores'`, because
  // the caller is a DIFFERENT population: other Oxy applications and agents
  // reading through `@mercaria.co/sdk`, often server-side from one address, and
  // keyed on ids and handles they can iterate. Sharing the storefront's bucket
  // would let an integration's backfill exhaust shopping for the people behind
  // the same address, or bound the integration by the storefront's shape.
  // At the defaults it is dominated by `general` above every route (#784's
  // reading), so what the scope buys today is the ability to tune this surface
  // without re-metering the storefront — stated rather than implied.
  | 'public-api';

/** The shared, prefixed Redis store for a scope, or `undefined` without Redis. */
function scopeStore(scope: RateLimitScope): RedisStore | undefined {
  const redis = getRedisClient();
  if (!redis) {
    log.general.info({ scope }, 'Rate limiter using in-memory store (REDIS_URL not set)');
    return undefined;
  }
  return new RedisStore({
    prefix: `rl:${scope}:`,
    sendCommand: (command: string, ...args: string[]) =>
      redis.call(command, ...args) as Promise<number | string>,
  });
}

const RATE_LIMITED_MESSAGE = 'Too many requests, please try again later.';

/**
 * The body of EVERY 429 a limiter here answers with — `general` above every
 * route, each scope, and the actor-keyed ones — in `~/Oxy/docs/api-conventions.md`'s
 * error shape: `{ error: { code: 'rate_limited', message, details: { retryAfterSeconds } } }`.
 * One body for the whole API, because `general` meters the public surface and
 * the internal one alike, so a per-surface body could not be honoured anyway.
 *
 * express-rate-limit sets `Retry-After` BEFORE it builds the body (both limiters
 * enable standard headers), so the seconds are read back from that header
 * rather than recomputed: one number, stated twice, never two numbers.
 */
export function rateLimitedBody(_req: Request, res: Response): MercariaErrorBody {
  const retryAfterSeconds = Number(res.getHeader('Retry-After'));
  return mercariaErrorBody(
    'rate_limited',
    RATE_LIMITED_MESSAGE,
    Number.isSafeInteger(retryAfterSeconds) && retryAfterSeconds >= 0
      ? { retryAfterSeconds }
      : undefined,
  );
}

/**
 * Build a rate-limit middleware for a scope. The scope drives a unique
 * `rl:<scope>:` Redis key prefix so limiters never share counters.
 */
export function makeRateLimiter(
  scope: RateLimitScope,
  options: Omit<OxyRateLimitOptions, 'store' | 'message'> = {},
): RequestHandler {
  const store = scopeStore(scope);
  // `createOxyRateLimit` answers the convention's 429 body itself,
  // `{ error: { code: 'rate_limited', message, details: { retryAfterSeconds } } }`,
  // with the same message `rateLimitedBody` states.
  return createOxyRateLimit(oxyClient, {
    ...options,
    message: RATE_LIMITED_MESSAGE,
    ...(store ? { store } : {}),
  });
}

/** Tunables for {@link makeActorRateLimiter}, mirroring the SDK's own names. */
export interface ActorRateLimitOptions {
  /** Budget for an identified actor — Oxy account or guest session. */
  identifiedMax?: number;
  /** Budget for an anonymous caller, keyed per IP. */
  anonymousMax?: number;
  /** Window in milliseconds. */
  windowMs?: number;
}

/** The SDK's own defaults, so an actor-aware scope is not quietly stricter. */
const DEFAULT_IDENTIFIED_MAX = 5_000;
const DEFAULT_ANONYMOUS_MAX = 600;
const DEFAULT_WINDOW_MS = 15 * 60 * 1_000;

/**
 * A rate limiter keyed on the resolved `CommerceActor` (#104 route requirement
 * 6, ADR 0003 D1).
 *
 * `createOxyRateLimit` keys per Oxy user or, failing that, per IP — which is
 * exactly wrong for guests: every guest behind one NAT or one mobile carrier
 * would share a single bucket, so a busy coffee shop rate-limits itself while a
 * farmer with a rotating address is barely touched. `actorRateKey` keys the
 * guest by their SESSION instead, which is both the fairer and the tighter
 * bound, and falls back to the IP only for callers with no identity at all.
 *
 * MUST be mounted AFTER `resolveCommerceActor`; without it every request looks
 * anonymous and the limiter silently degrades to per-IP. The key function fails
 * closed on that (it uses the anonymous branch) rather than throwing, because a
 * limiter that 500s is worse than one that is coarse.
 *
 * The anonymous branch runs its address through `ipKeyGenerator` FIRST, which
 * collapses an IPv6 address to its /64 prefix. Without it a v6 client bypasses
 * a per-IP budget by walking its own subnet — every consumer address gets at
 * least a /64, so "one address, one bucket" is a v4 assumption that does not
 * survive the move. express-rate-limit's own validator flags the raw form,
 * which is how this was caught rather than shipped.
 *
 * The ids inside a key are internal row/account ids and never leave the
 * backend — they are hashed into a Redis key and appear in no response and no
 * log line. The guest TOKEN is not among them; the resolver never puts it on
 * the request.
 */
export function makeActorRateLimiter(
  scope: RateLimitScope,
  options: ActorRateLimitOptions = {},
): RequestHandler {
  const store = scopeStore(scope);
  const identifiedMax = options.identifiedMax ?? DEFAULT_IDENTIFIED_MAX;
  const anonymousMax = options.anonymousMax ?? DEFAULT_ANONYMOUS_MAX;

  return rateLimit({
    windowMs: options.windowMs ?? DEFAULT_WINDOW_MS,
    limit: (req: Request) =>
      req.commerceActor?.kind === 'anonymous' ? anonymousMax : identifiedMax,
    keyGenerator: (req: Request) =>
      actorRateKey(req.commerceActor ?? { kind: 'anonymous' }, ipKeyGenerator(req.ip ?? 'unknown')),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: rateLimitedBody,
    ...(store ? { store } : {}),
  });
}
