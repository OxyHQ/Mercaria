/**
 * Seller onboarding on the Peable rail: a store or a P2P seller becomes a
 * Peable CONNECTED ACCOUNT of Mercaria's merchant (Peable ADR 0012), and
 * Mercaria's `provider_accounts` row mirrors it.
 *
 * This is the only module that knows what a Peable connected account looks
 * like. It reduces one to an {@link AccountSnapshot}; the verdict is derived in
 * `../account-readiness.ts` and written through `providerAccountRepository`, and
 * everything downstream — the checkout gate, the dashboard projection, the
 * payout records — reads the verdict and never the account.
 *
 * ## Mercaria opens the account; the SELLER onboards it
 *
 * Mercaria creates the account and mints a single-use hosted-onboarding link
 * with its own merchant identity. The seller completes the acquirer's hosted
 * flow in their own browser: identity data is collected and held there (ADR
 * 0001 D2) and never passes through Mercaria.
 *
 * ## Two halves of ONE account (ADR 0019 D2)
 *
 * The CARD half is the acquirer's KYC. The FAIRCOIN half names the seller's
 * own Oxy account — the store's owning account, or the P2P seller — whose
 * Peable wallet receives; no key is registered anywhere (Peable ADR 0021 D5).
 * Mercaria opens it, and only the SELLER can turn it on, by confirming from
 * their own Oxy session on Peable's page (Peable ADR 0012 D3). Either half can
 * be opened first; the other is added by the same `connectedAccounts.create`
 * under the same `external_ref`, so a seller has one `ca_…` and one row.
 *
 * ## Every writer re-reads; none applies a payload
 *
 * `connected_account.updated`, the create path and the seller's own refresh
 * all end at {@link applyAccount} with an account READ from the gateway. An
 * event body is a snapshot of a moment that has passed and deliveries are
 * unordered, so applying a retried delivery's payload would restore
 * requirements the seller has since satisfied. The repository's
 * compare-and-swap on the observation time keeps a slower read from
 * overwriting a fresher one.
 *
 * ## The one thing a unique index cannot undo
 *
 * An account at the gateway cannot be deleted. Peable converges a repeated
 * create on `external_ref` (the seller key, `store:<id>` / `user:<id>`), so two
 * racing onboarding clicks are answered with ONE account, and the
 * `provider_accounts` owner index is the second line rather than the first.
 *
 * ## A return to `return_url` proves nothing
 *
 * The link sends the seller back to Mercaria's own settings screen, composed
 * here from configuration and never from a request. Arriving there means the
 * browser came back; readiness comes only from a read of the account.
 */

import type {
  ProviderCapabilityStatus,
  ProviderOnboardingLink,
  ProviderOnboardingState,
  SellerFaircoinStatus,
  SellerPaymentSettings,
  SellerTermsStatus,
} from '@mercaria/shared-types';
import { isIP } from 'node:net';
import {
  PEABLE_MERCHANT_TERMS_URLS,
  PEABLE_MERCHANT_TERMS_VERSION,
} from '@peable.to/contracts/vocabulary/connect';
import { type ConnectedAccount, type Peable, PeableError } from '@peable.to/sdk';
import { config } from '../../../config/index.js';
import { getDb } from '../../../db/postgres.js';
import {
  applyProviderAccountState,
  findProviderAccountByOwner,
  findProviderAccountByProviderId,
  insertProviderAccount,
  type ProviderAccountRow,
} from '../../../db/payments/providerAccountRepository.js';
import { conflict, serviceUnavailable, validationError } from '../../../lib/errors/error-codes.js';
import { log } from '../../../lib/logger.js';
import { type AccountSnapshot, safeReasonCodes, toAccountState } from '../account-readiness.js';
import { enqueuePaymentEvent, providerAccountChangedEventId } from '../payment-outbox.service.js';
import { isFaircoinRailConfigured } from '../native-rail.js';
import {
  faircoinUnavailableReasonFor,
  findSellerAccount,
  notConnectedStatus,
  type SellerAccountOwner,
  sellerKeyFor,
  toProviderAccountStatus,
} from '../provider-account.service.js';
import { callPeable } from './errors.js';
import { createPeableClient } from './client.js';

let client: Peable | undefined;

/**
 * The one Peable client the marketplace's non-payment calls share — seller
 * accounts here, and the event handlers that re-read payouts, refunds and
 * disputes (`marketplace-events.ts`).
 *
 * Built on first use from `createPeableClient()` (the one module that reaches
 * the gateway, which suites replace with the fake gateway), so a deployment
 * without the rail never builds it. `PeablePaymentProvider` holds its own
 * instance from the same factory.
 */
export function peableGateway(): Peable {
  client ??= createPeableClient();
  return client;
}

/** A capability status, or `undefined` for one that was never requested. */
function capability(value: string | null): ProviderCapabilityStatus | undefined {
  return value === 'active' || value === 'inactive' || value === 'pending' ? value : undefined;
}

/**
 * Peable's own "a direct charge can be made on this account" verdict
 * (`direct_charges_ready`), when the account states one.
 *
 * Read structurally, because the published `ConnectedAccount` (contracts 6.8.0)
 * does not declare it yet: the field is Peable's to add, and until it does the
 * capability, `charges_enabled` and the terms decide. A present boolean is
 * authoritative; anything else is absent, never `true`.
 */
function directChargesReadyOf(account: ConnectedAccount): boolean | undefined {
  const stated = (account as { direct_charges_ready?: unknown }).direct_charges_ready;
  return typeof stated === 'boolean' ? stated : undefined;
}

/**
 * Reduce a Peable connected account to what Mercaria stores.
 *
 * The requirement ARRAYS are counted and thrown away — a count says "three
 * things are outstanding" and the hosted flow says which three, in the one
 * place that is allowed to know (ADR 0001 D2).
 */
export function snapshotPeableAccount(account: ConnectedAccount): AccountSnapshot {
  const transfers = capability(account.transfers_capability);
  const cardPayments = capability(account.card_payments_capability);
  const directChargesReady = directChargesReadyOf(account);
  const faircoin = account.faircoin;
  return {
    cardOpened: account.rails.includes('card'),
    ...(account.country ? { country: account.country.toUpperCase() } : {}),
    ...(faircoin
      ? {
          faircoin: {
            state: faircoin.status,
            network: faircoin.network,
            oxyAccountId: faircoin.oxy_user_id,
            ...(faircoin.registered_at !== null
              ? { confirmedAt: new Date(faircoin.registered_at * 1_000) }
              : {}),
          },
        }
      : {}),
    chargesEnabled: account.charges_enabled,
    payoutsEnabled: account.payouts_enabled,
    ...(cardPayments ? { cardPaymentsCapability: cardPayments } : {}),
    ...(directChargesReady === undefined ? {} : { directChargesReady }),
    ...(transfers ? { transfersCapability: transfers } : {}),
    payable: account.payable,
    currentlyDue: account.requirements.currently_due.length,
    eventuallyDue: account.requirements.eventually_due.length,
    pastDue: account.requirements.past_due.length,
    pendingVerification: account.requirements.pending_verification.length,
    disabledReasonCodes: safeReasonCodes(account.requirements.disabled_reason),
    ...(account.default_currency
      ? { defaultCurrency: account.default_currency.toUpperCase() }
      : {}),
    ...(account.tos_acceptance ? { termsVersion: account.tos_acceptance.terms_version } : {}),
  };
}

/**
 * The gateway's account id as it may appear in a log line: `ca_…a1b2`.
 *
 * Not a secret, and still shortened — a full id in an aggregated log is a
 * durable link between a log store and one seller's finances (#46, security 4).
 */
export function redactAccountId(accountId: string): string {
  return accountId.length <= 4 ? accountId : `${accountId.slice(0, 3)}…${accountId.slice(-4)}`;
}

/** Where the hosted flow sends this seller back to — server-composed, never a client's. */
function returnUrlFor(owner: SellerAccountOwner): string {
  return owner.ownerType === 'store'
    ? `${config.web.dashboardOrigin}/settings/payments`
    : `${config.web.origin.replace(/\/+$/, '')}/settings/payments`;
}

/**
 * A gateway failure, as the seller-facing surface reports it.
 *
 * A country the gateway cannot onboard is the seller's to change and is said
 * plainly; everything else is the gateway's, and the seller is told to try
 * again rather than shown the gateway's own message, which is written for an
 * integrator.
 */
function refusal(error: unknown, country?: string): Error {
  if (error instanceof PeableError && error.statusCode === 400 && error.param === 'country') {
    return validationError(
      `Sellers in ${country ?? 'this country'} cannot be onboarded for payments yet.`,
    );
  }
  log.general.error(
    {
      statusCode: error instanceof PeableError ? error.statusCode : undefined,
      code: error instanceof PeableError ? error.code : undefined,
    },
    '[Peable] a connected-account call failed',
  );
  return serviceUnavailable('The payment gateway could not be reached; try again shortly.');
}

/** The durable audit record of a readiness change (`provider_account_changed`). */
async function recordAccountChange(input: {
  row: ProviderAccountRow;
  previousState: ProviderOnboardingState;
  reason: 'created' | 'synced';
  at: Date;
}): Promise<void> {
  await enqueuePaymentEvent(getDb(), {
    id: providerAccountChangedEventId(input.row.id, input.row.onboardingState, input.at),
    eventType: 'provider_account_changed',
    payload: {
      accountRowId: input.row.id,
      ownerType: input.row.ownerType,
      ownerId: input.row.ownerId,
      previousState: input.previousState,
      onboardingState: input.row.onboardingState,
      reason: input.reason,
    },
  });
}

/**
 * Apply an account READ from the gateway to its row, announcing a change of
 * verdict.
 *
 * Announced only when THIS observation was applied and moved the verdict: a
 * concurrent, fresher read that won the compare-and-swap has already announced
 * whatever it changed.
 */
async function applyAccount(input: {
  row: ProviderAccountRow;
  account: ConnectedAccount;
  syncedAt: Date;
  reason: 'created' | 'synced';
}): Promise<ProviderAccountRow> {
  const { row, applied } = await applyProviderAccountState(getDb(), {
    id: input.row.id,
    state: toAccountState(snapshotPeableAccount(input.account), input.syncedAt),
  });
  const previousState = input.reason === 'created' ? 'not_connected' : input.row.onboardingState;
  if (applied && row.onboardingState !== previousState) {
    log.general.info(
      {
        accountRowId: row.id,
        ownerType: row.ownerType,
        ownerId: row.ownerId,
        providerAccountId: redactAccountId(row.providerAccountId),
        from: previousState,
        to: row.onboardingState,
      },
      '[Peable] seller payment readiness changed',
    );
    await recordAccountChange({ row, previousState, reason: input.reason, at: input.syncedAt });
  }
  return row;
}

/**
 * What the seller's browser said when they ticked the terms box (ADR 0022 D6).
 * Evidence only: relayed to the gateway, which keeps the address as a keyed hash.
 */
export interface TermsAcceptanceEvidence {
  readonly ip?: string | undefined;
  readonly userAgent?: string | undefined;
}

/** The IP as the gateway accepts it: a literal address, with a mapped IPv4 unwrapped. */
function evidenceIp(ip: string | undefined): string | undefined {
  if (!ip) return undefined;
  const unwrapped = ip.startsWith('::ffff:') ? ip.slice('::ffff:'.length) : ip;
  return isIP(unwrapped) === 0 ? undefined : unwrapped;
}

/**
 * The acceptance the gateway records: the CURRENT agreement set, now, with the
 * seller's own request as evidence. The version is the gateway's own constant —
 * Mercaria never spells one, so a bump there is the only thing that asks sellers
 * to accept again.
 */
function tosAcceptanceFor(evidence: TermsAcceptanceEvidence) {
  const ip = evidenceIp(evidence.ip);
  return {
    accepted: true as const,
    date: Math.floor(Date.now() / 1_000),
    terms_version: PEABLE_MERCHANT_TERMS_VERSION,
    ...(ip ? { ip } : {}),
    ...(evidence.userAgent ? { user_agent: evidence.userAgent.slice(0, 512) } : {}),
  };
}

/**
 * The payment provider's own agreement, whichever one Peable lists beside the two
 * Oxy documents. Mercaria names neither the provider nor its agreement: it relays
 * the link Peable publishes.
 */
function providerAgreementUrl(): string {
  const {
    merchant_terms: _terms,
    privacy_notice: _privacy,
    ...provider
  } = PEABLE_MERCHANT_TERMS_URLS;
  const [url] = Object.values(provider);
  if (url === undefined) throw new Error('Peable lists no provider agreement to show sellers');
  return url;
}

/** The terms a seller's card payments wait on, and whether THIS seller accepted them. */
function termsStatusOf(row: ProviderAccountRow | undefined): SellerTermsStatus {
  return {
    version: PEABLE_MERCHANT_TERMS_VERSION,
    accepted: row?.termsVersion === PEABLE_MERCHANT_TERMS_VERSION,
    urls: {
      merchantTerms: PEABLE_MERCHANT_TERMS_URLS.merchant_terms,
      privacyNotice: PEABLE_MERCHANT_TERMS_URLS.privacy_notice,
      connectedAccountAgreement: providerAgreementUrl(),
    },
  };
}

/**
 * The seller's connected account, opening one only if they have none.
 *
 * @param country Required only when no account exists; ignored afterwards —
 *   it is immutable at the acquirer, and quietly "updating" it would be a lie
 *   the row could not act on.
 */
async function ensureSellerAccount(
  owner: SellerAccountOwner,
  country: string | undefined,
  acceptance: TermsAcceptanceEvidence | undefined,
): Promise<ProviderAccountRow> {
  const db = getDb();
  const existing = await findProviderAccountByOwner(db, { provider: 'peable', ...owner });
  // An account with a card half is the one to onboard. One opened for FairCoin
  // alone has no country yet, and gains its card half below, under the same
  // `external_ref`, as the same `ca_…`.
  if (existing?.country) {
    if (existing.termsVersion === PEABLE_MERCHANT_TERMS_VERSION) return existing;
    // An account that has not accepted the CURRENT terms records the acceptance
    // now (ADR 0022 D6). The gateway converges on `external_ref` and, given a
    // `tos_acceptance`, records a newer version on the open account.
    if (acceptance === undefined) throw termsRequired();
    let accepted: ConnectedAccount;
    try {
      accepted = await peableGateway().connectedAccounts.create(
        {
          external_ref: sellerKeyFor(owner),
          country: existing.country,
          tos_acceptance: tosAcceptanceFor(acceptance),
        },
        { idempotencyKey: `acct-terms:${sellerKeyFor(owner)}:${PEABLE_MERCHANT_TERMS_VERSION}` },
      );
    } catch (error) {
      throw refusal(error, existing.country);
    }
    return await applyAccount({
      row: existing,
      account: accepted,
      syncedAt: new Date(),
      reason: 'synced',
    });
  }

  if (country === undefined) {
    throw validationError('Choose the country your business is based in to start onboarding.');
  }
  if (acceptance === undefined) throw termsRequired();
  const normalized = country.trim().toUpperCase();

  let account: ConnectedAccount;
  try {
    account = await peableGateway().connectedAccounts.create(
      {
        external_ref: sellerKeyFor(owner),
        country: normalized,
        // A store is a business and a P2P seller is a person. The hosted flow
        // refines this (a sole trader may end up an individual either way), so
        // it shortens the flow rather than asserting anything.
        business_type: owner.ownerType === 'store' ? 'company' : 'individual',
        // The seller's own acceptance, collected by Mercaria from an unticked box
        // and relayed with the seller's browser as evidence (ADR 0022 D6).
        tos_acceptance: tosAcceptanceFor(acceptance),
      },
      // Peable converges on `external_ref` whatever the key; the key makes a
      // retried request replay the same answer within its window too.
      { idempotencyKey: `acct:${sellerKeyFor(owner)}` },
    );
  } catch (error) {
    throw refusal(error, normalized);
  }

  const syncedAt = new Date();
  if (existing) {
    // The FairCoin-only seller's row, now with a card half: the create's answer
    // IS a read, and applying it records the country and the card verdict.
    return await applyAccount({ row: existing, account, syncedAt, reason: 'synced' });
  }
  const row = await insertProviderAccount(db, {
    provider: 'peable',
    ownerType: owner.ownerType,
    ownerId: owner.ownerId,
    providerAccountId: account.id,
    // The account's own answer, which is what the acquirer created it in.
    country: account.country ?? normalized,
  });
  log.general.info(
    {
      accountRowId: row.id,
      ownerType: row.ownerType,
      providerAccountId: redactAccountId(row.providerAccountId),
      country: row.country,
    },
    '[Peable] seller connected account opened',
  );
  // The create's answer IS a read of the account, so the first render is the
  // real requirements rather than a row of defaults an event corrects later.
  return await applyAccount({ row, account, syncedAt, reason: 'created' });
}

/**
 * Whether this deployment can start or resume onboarding at all.
 *
 * It needs the gateway's account events to be HEARD — a webhook secret, which
 * mounts `/webhooks/peable` — and NOT `PEABLE_ENABLED`. The rollout order is
 * the point: sellers onboard and reach `ready` first, and only then does
 * `PEABLE_ENABLED` let a buyer pay them. Gating onboarding on the buyer lever
 * would make the first seller impossible to onboard before the first buyer can
 * pay, and with that lever off no buyer is charged whatever a seller's state.
 */
function onboardingAvailable(): boolean {
  return config.payments.peable.webhooksEnabled;
}

/** A card account opens, and keeps selling, only on accepted terms (ADR 0022 D6). */
function termsRequired() {
  return validationError('Accept the payment terms to set up card payments.');
}

/**
 * How old a not-ready account's last read may be before the settings screen asks the
 * gateway again. A seller who just finished something and reloads is not left looking at
 * a verdict a change of rules made stale — and a screen left open is not a request loop.
 */
const STALE_ACCOUNT_MS = 60_000;

/**
 * A card account that is not `ready` is re-read from the gateway when its stored
 * verdict is old (ADR 0022 D8), and the re-derived verdict is stored.
 *
 * Why here. Readiness is the verdict of the LAST read of an account, and a change to
 * how it is derived leaves every account's stored verdict as the old rule made it until
 * something reads the account again. The gateway's `connected_account.updated` does it
 * for an account that changes; this does it for the seller who opens their payments
 * settings — the only person who can act on a verdict, and the one who needs to see the
 * current one. It can only ever apply what the gateway reports: an account whose terms
 * are not the current version derives `action_required` however often it is read, so a
 * re-read can make no seller ready who has not accepted.
 *
 * Best effort: a gateway failure leaves the stored row as it was and is logged, because
 * the settings screen must load when the gateway does not.
 */
async function healStaleCardAccount(
  row: ProviderAccountRow | undefined,
): Promise<ProviderAccountRow | undefined> {
  if (!row?.country || row.onboardingState === 'ready' || row.onboardingState === 'disabled') {
    return row;
  }
  if (!onboardingAvailable()) return row;
  if (row.lastSyncedAt && Date.now() - row.lastSyncedAt.getTime() < STALE_ACCOUNT_MS) return row;
  try {
    const account = await peableGateway().connectedAccounts.retrieve(row.providerAccountId);
    return await applyAccount({ row, account, syncedAt: new Date(), reason: 'synced' });
  } catch (error) {
    log.general.warn(
      {
        err: error,
        accountRowId: row.id,
        providerAccountId: redactAccountId(row.providerAccountId),
      },
      '[Peable] could not re-read a seller account for the settings screen; showing the stored verdict',
    );
    return row;
  }
}

/** The seller-facing payments settings: their standing plus what this deployment can do. */
export async function readSellerPaymentSettings(
  owner: SellerAccountOwner,
): Promise<SellerPaymentSettings> {
  const row = await healStaleCardAccount(await findSellerAccount(owner));
  return {
    account: row ? toProviderAccountStatus(row) : notConnectedStatus(owner),
    terms: termsStatusOf(row),
    faircoin: await describeSellerFaircoin(row),
    onboardingAvailable: onboardingAvailable(),
  };
}

/**
 * The seller's FairCoin standing, with the reason it cannot be paid when it
 * cannot — ALWAYS reported (ADR 0019 D4), never left out because it is not
 * ready. The network reason is Peable's deployment gate (Peable ADR 0002) and
 * is the one a seller can do nothing about; it is read last, so a seller who
 * still has a step to take is told about THAT first.
 */
async function describeSellerFaircoin(
  row: ProviderAccountRow | undefined,
): Promise<SellerFaircoinStatus> {
  const network = row?.faircoinNetwork ?? config.payments.peable.faircoinNetwork;
  const base = {
    state: row?.faircoinState ?? 'not_connected',
    network,
    ...(row?.faircoinOxyAccountId ? { receivingOxyAccountId: row.faircoinOxyAccountId } : {}),
    ...(row?.faircoinConfirmedAt ? { confirmedAt: row.faircoinConfirmedAt.toISOString() } : {}),
  } satisfies Omit<SellerFaircoinStatus, 'payable'>;
  const reason = await faircoinUnavailableReasonFor(row);
  return reason
    ? { ...base, payable: false, unavailableReason: reason }
    : { ...base, payable: true };
}

/**
 * Open (or re-use) the seller's FAIRCOIN half and mint the link on which the
 * seller confirms it — ADR 0019 D2.
 *
 * `receiver` is the Oxy account whose Peable wallet will receive: the store's
 * owning account or the P2P seller, decided by the CONTROLLER from the loaded
 * store or the session and never from a request body. It cannot change later
 * at the gateway (a store that changes hands is a new seller there), so an
 * account already opened for a different receiver is refused rather than
 * quietly kept paying the old one.
 *
 * Opening the half needs only the gateway; nothing about it makes the seller
 * payable. Only the seller's own confirmation does, refused by Peable while
 * that account has no Peable wallet (`faircoin_wallet_missing`), which the
 * seller sees on Peable's page.
 */
export async function createSellerFaircoinLink(input: {
  owner: SellerAccountOwner;
  receiver: string;
}): Promise<ProviderOnboardingLink> {
  if (!onboardingAvailable() || !isFaircoinRailConfigured()) {
    throw serviceUnavailable('FairCoin payments are not available on this deployment yet.');
  }
  const row = await ensureSellerFaircoinHalf(input.owner, input.receiver);
  if (row.faircoinState === 'active') {
    throw conflict('FairCoin payments are already confirmed for this account.');
  }
  const url = returnUrlFor(input.owner);
  try {
    const link = await peableGateway().connectedAccounts.createAccountLink(row.providerAccountId, {
      refresh_url: url,
      return_url: url,
      rail: 'faircoin',
    });
    log.general.info(
      {
        accountRowId: row.id,
        ownerType: row.ownerType,
        providerAccountId: redactAccountId(row.providerAccountId),
      },
      '[Peable] seller FairCoin confirmation link minted',
    );
    return { url: link.url, expiresAt: new Date(link.expires_at * 1_000).toISOString() };
  } catch (error) {
    throw refusal(error);
  }
}

/** The seller's account with its FairCoin half open, opening either as needed. */
async function ensureSellerFaircoinHalf(
  owner: SellerAccountOwner,
  receiver: string,
): Promise<ProviderAccountRow> {
  const db = getDb();
  const existing = await findProviderAccountByOwner(db, { provider: 'peable', ...owner });
  if (existing && existing.faircoinState !== 'not_connected') {
    if (existing.faircoinOxyAccountId !== receiver) {
      throw conflict(
        "This seller's FairCoin payments were set up for a different Oxy account. Contact " +
          'Mercaria support to move them.',
      );
    }
    return existing;
  }

  const network = config.payments.peable.faircoinNetwork;
  let account: ConnectedAccount;
  try {
    // Converges on `external_ref`: a card seller gains the FairCoin half on the
    // SAME `ca_…`, and a repeated click answers the same account.
    account = await peableGateway().connectedAccounts.create(
      { external_ref: sellerKeyFor(owner), faircoin: { network, oxy_user_id: receiver } },
      { idempotencyKey: `acct-faircoin:${sellerKeyFor(owner)}:${network}` },
    );
  } catch (error) {
    if (error instanceof PeableError && error.statusCode === 409) {
      throw conflict(
        "This seller's FairCoin payments were set up differently at Peable. Contact Mercaria " +
          'support to look into it.',
      );
    }
    throw refusal(error);
  }

  const syncedAt = new Date();
  const row =
    existing ??
    (await insertProviderAccount(db, {
      provider: 'peable',
      ownerType: owner.ownerType,
      ownerId: owner.ownerId,
      providerAccountId: account.id,
      ...(account.country ? { country: account.country.toUpperCase() } : {}),
    }));
  log.general.info(
    {
      accountRowId: row.id,
      ownerType: row.ownerType,
      providerAccountId: redactAccountId(row.providerAccountId),
      network,
    },
    '[Peable] seller FairCoin half opened',
  );
  return await applyAccount({ row, account, syncedAt, reason: existing ? 'synced' : 'created' });
}

/**
 * A fresh hosted-onboarding link for this seller, opening their account first
 * if this is the first time.
 *
 * Minted per request and never stored: single-use and minutes long. Both URLs
 * are the seller's own settings screen — `refresh_url` (the link expired) and
 * `return_url` (they left the flow) are the same answer, a screen that re-reads
 * the account and offers to mint another link.
 */
export async function createSellerOnboardingLink(input: {
  owner: SellerAccountOwner;
  country?: string;
  /** Present exactly when the seller ticked the terms box on THIS request. */
  acceptance?: TermsAcceptanceEvidence;
}): Promise<ProviderOnboardingLink> {
  if (!onboardingAvailable()) {
    throw serviceUnavailable('Payment onboarding is not available on this deployment yet.');
  }
  const row = await ensureSellerAccount(input.owner, input.country, input.acceptance);
  const url = returnUrlFor(input.owner);
  try {
    const link = await peableGateway().connectedAccounts.createAccountLink(
      row.providerAccountId,
      { refresh_url: url, return_url: url, rail: 'card' },
      // Deliberately NO durable key: a link is single-use, so a retry must mint
      // a new one rather than replay a link that may already have been opened.
    );
    log.general.info(
      {
        accountRowId: row.id,
        ownerType: row.ownerType,
        providerAccountId: redactAccountId(row.providerAccountId),
      },
      '[Peable] seller onboarding link minted',
    );
    return { url: link.url, expiresAt: new Date(link.expires_at * 1_000).toISOString() };
  } catch (error) {
    throw refusal(error);
  }
}

/**
 * Re-read the seller's account NOW, for a seller watching their settings
 * screen after coming back from the hosted flow.
 *
 * `refresh` asks the gateway to read the acquirer rather than answer from its
 * own copy — the same read its sweep and inbound events make, on demand.
 */
export async function refreshSellerAccount(
  owner: SellerAccountOwner,
): Promise<SellerPaymentSettings> {
  const row = await findProviderAccountByOwner(getDb(), { provider: 'peable', ...owner });
  if (row && onboardingAvailable()) {
    let account: ConnectedAccount;
    try {
      account = await peableGateway().connectedAccounts.refresh(row.providerAccountId, {});
    } catch (error) {
      throw refusal(error);
    }
    await applyAccount({ row, account, syncedAt: new Date(), reason: 'synced' });
  }
  return await readSellerPaymentSettings(owner);
}

/**
 * Re-read one connected account and apply what it says — the
 * `connected_account.updated` path.
 *
 * An id Mercaria has no row for is `undefined`, not an error: an account the
 * gateway opened for another environment, or one whose create answer this task
 * has not finished recording — and that create path applies its own read, so
 * nothing is lost by not inventing a row here.
 *
 * A gateway failure is classified like every other Peable call, so the event
 * drain retries what can succeed and dead-letters what cannot.
 */
export async function syncPeableAccount(
  providerAccountId: string,
): Promise<ProviderAccountRow | undefined> {
  const row = await findProviderAccountByProviderId(getDb(), 'peable', providerAccountId);
  if (!row) return undefined;
  const account = await callPeable('getStatus', () =>
    peableGateway().connectedAccounts.retrieve(providerAccountId),
  );
  // Read AFTER the call returns, so the ordering key never claims an
  // observation is fresher than it is.
  return await applyAccount({ row, account, syncedAt: new Date(), reason: 'synced' });
}
