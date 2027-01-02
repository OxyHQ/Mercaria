/**
 * THE in-memory Peable gateway for the payment realdb suites — one definition
 * of the fake, so the suites that open payments (checkout) and the ones that
 * move money back (refunds, reconciliation, repairs, holds) cannot drift into
 * two different pictures of one SDK.
 *
 * It stands in for `createPeableClient()` — the one module that reaches the
 * gateway — so EVERYTHING above it is the real code: `PeablePaymentProvider`
 * maps these answers exactly as it maps the real gateway's, and the payment
 * domain, the ledger, the outbox, the signed ingress and the sweeps run
 * unchanged against a real Postgres. A suite wires it in with:
 *
 * ```ts
 * const gateway = await vi.hoisted(async () =>
 *   (await import('…/helpers/fake-peable-gateway.js')).createFakePeableGateway(),
 * );
 * vi.mock('…/peable/client.js', () => gateway.clientModule());
 * ```
 *
 * ## It answers in the WIRE's shapes, and honours the wire's idempotency
 *
 * One renderer per object ({@link renderIntent}, `renderTransfer`) with the
 * published contract's field names: amounts are canonical integer STRINGS, every
 * intent carries its own `client_secret` (the payer's), a payable card intent
 * also carries `client_action: { kind: 'client_secret' }` (the acquirer's), a
 * transfer carries the cumulative `amount_reversed` and the `reversal` that leg
 * created, and a refund list carries `remaining_refundable`. One
 * `Idempotency-Key` produces one object however often it is presented — a
 * replayed create answers the intent it made, and a released hold or a retried
 * refund re-enters with the same `tr:` / `re:` / `trr:` key — because a fake
 * that minted a second object would hide the one mistake this domain cannot
 * recover from.
 *
 * ## Refusals are the gateway's own error classes
 *
 * The adapter classifies a failure by `PeableError.statusCode`: a 4xx other than
 * 408/429 is permanent, anything without a status is retryable. So an armed
 * refusal throws a real `PeableInvalidRequestError` with a 400, and an
 * unreachable intent or a lost create answer throws a plain `Error`, which is
 * what a dropped connection looks like from above the SDK.
 *
 * ## Every minted id carries a per-instance nonce
 *
 * The ids land in `provider_object_id` columns, and Mercaria resolves a
 * delivery by `(provider, provider_object_id)`. The realdb files share ONE
 * database in parallel, so two files both minting `pi_…_1` would settle each
 * other's payments — which is exactly what happened before the nonce.
 *
 * ## Deliveries are signed longhand
 *
 * {@link signPeablePayload} is the gateway's scheme
 * (`t=<unix>,v1=<hex hmac-sha256 of "<t>.<rawBody>">`) written out, never
 * `verify.ts`, so a suite cannot agree with the code under test by
 * construction.
 *
 * It is NOT a gateway. It does not settle, convert or charge fees, and nothing
 * here stands in for a real call (ADR 0009 D18).
 */

import { createHmac, randomUUID } from 'node:crypto';
import { PEABLE_MERCHANT_TERMS_VERSION } from '@peable.to/contracts/vocabulary/connect';
import { PEABLE_API_VERSION, PeableInvalidRequestError, type Peable } from '@peable.to/sdk';

/** The gateway's PaymentIntent statuses this fake can hold an intent in. */
export type FakeIntentStatus =
  'requires_payment_method' | 'requires_action' | 'processing' | 'succeeded' | 'canceled';

/** One card PaymentIntent, as the gateway's books hold it. */
export interface FakeIntent {
  id: string;
  status: FakeIntentStatus;
  amount: bigint;
  currency: string;
  /** The sum of SUCCEEDED refunds — the gateway's `amount_refunded`. */
  refunded: bigint;
  /** Set to render a declined attempt (`last_payment_error`); still payable. */
  declined?: boolean;
  metadata: Record<string, string>;
  /**
   * The ACQUIRER's confirmation secret: what `client_action.value` carries while
   * the intent is payable. Mercaria never hands it to a buyer.
   */
  clientSecret: string;
  /**
   * The intent's own `client_secret` — the PAYER's capability over it, which
   * the storefront's payer SDK mounts on. Distinct from {@link clientSecret} so
   * a suite can tell which of the two reached a handoff.
   */
  payerSecret?: string;
  /**
   * The conversion the acquirer applied to this charge's money on the platform
   * balance (units of settlement currency per unit of the charge's), when it
   * converted. A refund's settled figure is its amount at this rate.
   */
  settlementRate?: number;
  /**
   * A DIRECT card charge (Peable ADR 0015 §2): the seller the charge was made on,
   * and Peable's application fee on it.
   */
  direct?: { connectedAccount: string; applicationFee: bigint };
  /** ADR 0019: a FairCoin on-behalf intent — its seller, chain and receive address. */
  faircoin?: {
    connectedAccount: string | null;
    network: string;
    address: string;
    /** ADR 0021 D6: every output of the ONE transaction (one per seller). */
    outputs?: { address: string; amount: bigint; connectedAccount: string }[];
  };
}

/** One Checkout Session (ADR 0021): a cart, one line per seller order. */
export interface FakeSession {
  id: string;
  status: 'open' | 'complete' | 'expired';
  currency: string;
  amount: bigint;
  lines: { name: string; amount: bigint; connectedAccount: string | null }[];
  metadata: Record<string, string>;
  /** `payment_intent_data.metadata`, copied to every payment the session creates. */
  paymentMetadata: Record<string, string>;
  /** `payment_intent_data.application_fee_amount`: the platform's fee on a direct card charge. */
  applicationFee?: bigint | null;
  clientReferenceId: string | null;
  expiresAt: number;
  /** The CURRENT payment — the one the payer last confirmed. */
  intentId: string | null;
  clientSecret: string;
}

/** A session as the gateway renders it — for API answers and event payloads alike. */
export function renderSession(session: FakeSession): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: session.id,
    object: 'checkout_session',
    livemode: false,
    mode: 'payment',
    ui_mode: 'embedded',
    status: session.status,
    payment_status: session.status === 'complete' ? 'paid' : 'unpaid',
    currency: session.currency,
    amount_total: minor(session.amount),
    payment_intent: session.intentId,
    client_reference_id: session.clientReferenceId,
    metadata: { ...session.metadata },
    client_secret: session.clientSecret,
    url: null,
    expires_at: session.expiresAt,
    created: now,
  };
}

/** One transfer to a seller's connected account. */
export interface FakeTransfer {
  id: string;
  intentId: string;
  connectedAccount: string;
  amount: bigint;
  reversed: bigint;
}

/**
 * One seller's connected account, as the gateway's books hold it — the card
 * half only (Mercaria never opens a FairCoin half).
 */
export interface FakeAccount {
  id: string;
  externalRef: string;
  country: string;
  defaultCurrency: string | null;
  payable: boolean;
  payoutsEnabled: boolean;
  chargesEnabled: boolean;
  transfersCapability: 'active' | 'inactive' | 'pending' | null;
  currentlyDue: string[];
  eventuallyDue: string[];
  pastDue: string[];
  pendingVerification: string[];
  disabledReason: string | null;
  /** Whether a CARD half was opened (a FairCoin-only seller has none). */
  cardOpened?: boolean;
  /** The agreement version the seller accepted for card payments, once they did. */
  termsVersion?: string;
  /** Overrides the card-payments capability the fake derives from `chargesEnabled`. */
  cardPaymentsCapability?: 'active' | 'inactive' | 'pending' | null;
  /** Peable's "a direct charge can be made here" verdict; derived from the parts when unset. */
  directChargesReady?: boolean;
  /** Render the account WITHOUT `direct_charges_ready` — a gateway that predates the field. */
  omitDirectChargesReady?: boolean;
  /** The FairCoin half (ADR 0019 D2), when one was opened. */
  faircoin?: {
    network: string;
    oxyUserId: string;
    status: 'pending' | 'active';
    registeredAt: number | null;
  };
}

/** One refund as the gateway's books hold it — merchant-made or imported from the acquirer. */
export interface FakeRefund {
  id: string;
  intentId: string;
  amount: bigint;
  currency: string;
  status: 'pending' | 'succeeded' | 'failed' | 'canceled';
  externalRef: string | null;
  origin: 'merchant' | 'provider';
  failureCode: string | null;
}

/** One dispute as the gateway's books hold it, with its withdrawal when there is one. */
export interface FakeDispute {
  id: string;
  intentId: string;
  amount: bigint;
  currency: string;
  status: 'needs_response' | 'under_review' | 'won' | 'lost';
  reason: string;
  /** The balance withdrawal; `null` is an INQUIRY, which moves no money. */
  withdrawal: { gross: bigint; fee: bigint } | null;
  dueBy: number | null;
}

/** One payout of a seller's connected account to their bank. */
export interface FakePayout {
  id: string;
  account: string;
  amount: bigint;
  currency: string;
  status: 'pending' | 'in_transit' | 'paid' | 'failed' | 'canceled';
  arrivalDate: number | null;
  failureCode: string | null;
}

/** What one recorded mutating call carried. */
export interface FakeCall {
  params: Record<string, unknown>;
  idempotencyKey: string | undefined;
}

/** What one recorded reversal carried. */
export interface FakeReversalCall extends FakeCall {
  transferId: string;
}

interface IdempotencyOptions {
  idempotencyKey?: string;
}

/** A Mercaria minor-unit amount as the gateway's canonical integer string. */
function minor(value: bigint): string {
  return value.toString();
}

/** A permanent refusal, in the gateway's own error class. */
function refusal(message: string, code: string): PeableInvalidRequestError {
  return new PeableInvalidRequestError(message, { statusCode: 400, code });
}

/**
 * An intent as the gateway renders it — THE renderer, for API answers and for
 * event payloads alike.
 *
 * `client_action` is what a create and a merchant retrieve carry for a card
 * payment that can still be paid; an event never carries it.
 */
export function renderIntent(
  intent: FakeIntent,
  options: { clientAction: boolean },
): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  const payable = intent.status !== 'succeeded' && intent.status !== 'canceled';
  return {
    id: intent.id,
    object: 'payment_intent',
    livemode: false,
    rail: intent.faircoin ? 'faircoin' : 'card',
    status: intent.status,
    amount: minor(intent.amount),
    amount_received: minor(intent.status === 'succeeded' ? intent.amount : 0n),
    amount_refunded: minor(intent.refunded),
    currency: intent.currency,
    merchant_id: 'merch_fixture',
    faircoin: intent.faircoin
      ? {
          network: intent.faircoin.network,
          address: intent.faircoin.outputs ? null : intent.faircoin.address,
          outputs: (
            intent.faircoin.outputs ?? [
              {
                address: intent.faircoin.address,
                amount: intent.amount,
                connectedAccount: intent.faircoin.connectedAccount,
              },
            ]
          ).map((output) => ({
            address: output.address,
            amount: minor(output.amount),
            connected_account: output.connectedAccount,
          })),
          txid: null,
          confirmations: 0,
          required_confirmations: 6,
          quote: null,
        }
      : null,
    connected_account: intent.faircoin?.connectedAccount ?? intent.direct?.connectedAccount ?? null,
    application_fee_amount: intent.direct ? minor(intent.direct.applicationFee) : null,
    next_action:
      intent.faircoin && intent.status === 'requires_action'
        ? {
            type: 'faircoin_payment',
            faircoin_payment: {
              address: intent.faircoin.address,
              network: intent.faircoin.network,
              amount: minor(intent.amount),
              currency: 'FAIR',
              uri: `faircoin:${intent.faircoin.address}?amount=${minor(intent.amount)}`,
            },
          }
        : null,
    client_secret: intent.payerSecret ?? `${intent.id}_payer_secret_fixture`,
    metadata: { ...intent.metadata },
    last_payment_error: intent.declined
      ? { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' }
      : null,
    ...(options.clientAction && payable && !intent.faircoin
      ? { client_action: { kind: 'client_secret', value: intent.clientSecret } }
      : {}),
    expires_at: now + 3_600,
    created: now,
    updated_at: now,
  };
}

function renderTransfer(transfer: FakeTransfer): Record<string, unknown> {
  return {
    id: transfer.id,
    object: 'transfer',
    livemode: false,
    payment_intent: transfer.intentId,
    connected_account: transfer.connectedAccount,
    amount: minor(transfer.amount),
    amount_reversed: minor(transfer.reversed),
    status:
      transfer.reversed === 0n
        ? 'paid'
        : transfer.reversed >= transfer.amount
          ? 'reversed'
          : 'partially_reversed',
  };
}

/** A refund as the gateway renders it — for API answers and event payloads alike. */
export function renderRefund(refund: FakeRefund): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: refund.id,
    object: 'refund',
    livemode: false,
    external_ref: refund.externalRef,
    origin: refund.origin,
    payment_intent: refund.intentId,
    amount: minor(refund.amount),
    currency: refund.currency,
    status: refund.status,
    reason: null,
    failure_code: refund.failureCode,
    metadata: {},
    created: now,
    updated_at: now,
  };
}

/** A dispute as the gateway renders it — for API answers and event payloads alike. */
export function renderDispute(dispute: FakeDispute): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  const closed = dispute.status === 'won' || dispute.status === 'lost';
  return {
    id: dispute.id,
    object: 'dispute',
    livemode: false,
    amount: minor(dispute.amount),
    currency: dispute.currency,
    charge: null,
    payment_intent: dispute.intentId,
    status: dispute.status,
    reason: dispute.reason,
    is_charge_refundable: false,
    evidence_details: {
      due_by: closed ? null : dispute.dueBy,
      has_evidence: false,
      past_due: false,
      submission_count: 0,
      submitted_at: null,
    },
    metadata: {},
    created: now,
    updated_at: now,
  };
}

/** A settlement the gateway has no figure for: every number `null`, never `0`. */
function unknownSettlement(references: Record<string, string | null>): Record<string, unknown> {
  return {
    object: 'settlement',
    livemode: false,
    ...references,
    status: 'unknown',
    gross: null,
    fee: null,
    net: null,
    currency: null,
    available_on: null,
    exchange_rate: null,
  };
}

/** A payout as the gateway renders it — for API answers and event payloads alike. */
export function renderPayout(payout: FakePayout): Record<string, unknown> {
  return {
    id: payout.id,
    object: 'payout',
    livemode: false,
    account: payout.account,
    amount: minor(payout.amount),
    currency: payout.currency,
    status: payout.status,
    arrival_date: payout.arrivalDate,
    automatic: true,
    method: 'standard',
    type: 'bank_account',
    description: null,
    statement_descriptor: null,
    failure_code: payout.failureCode,
    balance_transaction: null,
    metadata: {},
    created: Math.floor(Date.now() / 1000),
  };
}

/** A connected account as the gateway renders it — for API answers and event payloads alike. */
/**
 * `direct_charges_ready` and its blocker as Peable renders them: the same check a direct
 * charge makes — a card account, the CURRENT terms, charges enabled, card payments active.
 */
function directChargesFields(account: FakeAccount): Record<string, unknown> {
  const cardPayments =
    account.cardPaymentsCapability !== undefined
      ? account.cardPaymentsCapability
      : account.chargesEnabled
        ? 'active'
        : 'pending';
  const blocker =
    account.cardOpened === false
      ? 'no_card_account'
      : account.termsVersion !== PEABLE_MERCHANT_TERMS_VERSION
        ? 'terms_not_accepted'
        : cardPayments !== 'active'
          ? 'card_payments_not_active'
          : !account.chargesEnabled
            ? 'charges_disabled'
            : null;
  const ready = account.directChargesReady ?? blocker === null;
  return {
    direct_charges_ready: ready,
    direct_charges_blocker: ready ? null : (blocker ?? 'account_not_configured'),
  };
}

export function renderAccount(account: FakeAccount): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: account.id,
    object: 'connected_account',
    livemode: false,
    external_ref: account.externalRef,
    rails: [
      ...(account.cardOpened === false ? [] : ['card']),
      ...(account.faircoin ? ['faircoin'] : []),
    ],
    faircoin: account.faircoin
      ? {
          network: account.faircoin.network,
          status: account.faircoin.status,
          oxy_user_id: account.faircoin.oxyUserId,
          registered_at: account.faircoin.registeredAt,
        }
      : null,
    country: account.cardOpened === false ? null : account.country,
    default_currency: account.defaultCurrency,
    payable: account.payable,
    payouts_enabled: account.payoutsEnabled,
    charges_enabled: account.chargesEnabled,
    transfers_capability: account.transfersCapability,
    card_payments_capability:
      account.cardPaymentsCapability !== undefined
        ? account.cardPaymentsCapability
        : account.chargesEnabled
          ? 'active'
          : 'pending',
    ...(account.omitDirectChargesReady ? {} : directChargesFields(account)),
    requirements: {
      currently_due: [...account.currentlyDue],
      eventually_due: [...account.eventuallyDue],
      past_due: [...account.pastDue],
      pending_verification: [...account.pendingVerification],
      disabled_reason: account.disabledReason,
    },
    tos_acceptance: account.termsVersion
      ? { date: now, terms_version: account.termsVersion }
      : null,
    last_synced_at: now,
    created: now,
    updated_at: now,
  };
}

/**
 * Sign a raw delivery body the way the GATEWAY does — THE signing helper.
 *
 * Longhand on purpose; see this file's docblock.
 */
export function signPeablePayload(
  payload: string,
  secret: string,
  timestamp: number = Math.floor(Date.now() / 1000),
): string {
  const signature = createHmac('sha256', secret)
    .update(`${String(timestamp)}.${payload}`)
    .digest('hex');
  return `t=${String(timestamp)},v1=${signature}`;
}

/** Build one fake gateway. Each suite holds its own, reset between cases. */
export function createFakePeableGateway() {
  const tag = randomUUID().replaceAll('-', '').slice(0, 12);
  const intents = new Map<string, FakeIntent>();
  const transfers = new Map<string, FakeTransfer>();
  const accounts = new Map<string, FakeAccount>();
  const refunds = new Map<string, FakeRefund>();
  const disputes = new Map<string, FakeDispute>();
  const payouts = new Map<string, FakePayout>();
  const sessions = new Map<string, FakeSession>();
  /** A session create's `Idempotency-Key` → the session it made. */
  const sessionsByKey = new Map<string, string>();
  /** A create's `Idempotency-Key` → the intent it made, re-rendered on replay. */
  const intentsByKey = new Map<string, string>();
  /** Every other mutating call's `Idempotency-Key` → the answer it produced. */
  const byKey = new Map<string, Record<string, unknown>>();

  const state = {
    intents,
    transfers,
    sessions,
    /** Every `checkout.sessions.create` call, in order. */
    sessionCalls: [] as FakeCall[],
    /** Every session id `checkout.sessions.expire` was asked for. */
    expireCalls: [] as string[],
    intentsByKey,
    intentCalls: [] as FakeCall[],
    cancelCalls: [] as string[],
    /** Every intent id `paymentIntents.retrieve` was asked for, in order. */
    retrieves: [] as string[],
    refundCalls: [] as FakeCall[],
    transferCalls: [] as FakeCall[],
    reversalCalls: [] as FakeReversalCall[],
    /** Every `connectedAccounts.create` call, in order. */
    accountCalls: [] as FakeCall[],
    /** Every account link minted: which account, and the URLs it carried. */
    linkCalls: [] as { accountId: string; params: Record<string, unknown> }[],
    /** Countries the gateway refuses to open a card account in (a 400 on `country`). */
    refusedCountries: new Set<string>(),
    /** Intents whose refunds the gateway REFUSES (a 400). */
    refundFailures: new Set<string>(),
    /** Transfers whose reversals the gateway REFUSES — per seller, as D7's failure is. */
    reversalFailures: new Set<string>(),
    /** Intents the gateway cannot be reached for. */
    unreadableIntents: new Set<string>(),
    /**
     * The next create is ACCEPTED by the gateway and its answer is lost — the
     * ambiguous timeout a durable idempotency key exists to recover from.
     */
    acceptThenTimeout: false,
    /** A seller (`ca_…`) whose direct charge the gateway refuses with `account_not_ready`. */
    refuseSessionFor: null as string | null,
    /** ADR 0019: the `faircoin` entry's reason on Mercaria's own configuration (the network gate). */
    faircoinConfigurationReason: null as string | null,
    /** The next FairCoin intent create is refused with this Peable code (409). */
    faircoinCreateRefusal: null as string | null,
    nextId: 0,
  };

  function nextId(prefix: string): string {
    state.nextId += 1;
    return `${prefix}_fake_${tag}_${String(state.nextId)}`;
  }

  function intentOf(id: string): FakeIntent {
    const intent = intents.get(id);
    if (!intent) throw refusal(`No such payment_intent: '${id}'`, 'resource_missing');
    return intent;
  }

  function accountOf(id: string): FakeAccount {
    const account = accounts.get(id);
    if (!account) throw refusal(`No such connected_account: '${id}'`, 'resource_missing');
    return account;
  }

  function replay(key: string | undefined): Record<string, unknown> | undefined {
    return key === undefined ? undefined : byKey.get(key);
  }

  function remember(key: string | undefined, answer: Record<string, unknown>) {
    if (key !== undefined) byKey.set(key, answer);
    return answer;
  }

  function sessionOf(id: string): FakeSession {
    const session = sessions.get(id);
    if (!session) throw refusal(`No such checkout_session: '${id}'`, 'resource_missing');
    return session;
  }

  const client = {
    checkout: {
      sessions: {
        create: (
          params: {
            line_items: {
              price_data: { currency: string; unit_amount: string; product_data: { name: string } };
              quantity: number;
              connected_account?: string;
            }[];
            metadata?: Record<string, string>;
            payment_intent_data?: {
              metadata?: Record<string, string>;
              application_fee_amount?: string;
            };
            client_reference_id?: string;
            expires_at?: number;
            payment_method_types?: string[];
          },
          options?: IdempotencyOptions,
        ) => {
          const idempotencyKey = options?.idempotencyKey;
          state.sessionCalls.push({ params, idempotencyKey });
          const existing = idempotencyKey ? sessionsByKey.get(idempotencyKey) : undefined;
          if (existing) return Promise.resolve(renderSession(sessionOf(existing)));
          if (
            state.refuseSessionFor !== null &&
            params.line_items.some((line) => line.connected_account === state.refuseSessionFor)
          ) {
            return Promise.reject(
              new PeableInvalidRequestError('This seller cannot accept direct card payments yet.', {
                statusCode: 409,
                code: 'account_not_ready',
              }),
            );
          }
          // Peable ADR 0015 §2: a card session offers ONE seller's direct charge. A
          // platform groups a multi-seller cart by seller and opens one session
          // each; only a FairCoin-only session may name several.
          const sellers = new Set(params.line_items.map((line) => line.connected_account));
          const faircoinOnly =
            params.line_items[0]?.price_data.currency === 'FAIR' ||
            (params.payment_method_types !== undefined &&
              params.payment_method_types.every((method) => method === 'faircoin'));
          if (sellers.size > 1 && !faircoinOnly) {
            return Promise.reject(
              new PeableInvalidRequestError(
                'Card checkout needs one seller per session. Create a separate checkout for each seller.',
                { statusCode: 409, code: 'account_not_ready' },
              ),
            );
          }
          const id = nextId('cs');
          const lines = params.line_items.map((line) => ({
            name: line.price_data.product_data.name,
            amount: BigInt(line.price_data.unit_amount) * BigInt(line.quantity),
            connectedAccount: line.connected_account ?? null,
          }));
          const session: FakeSession = {
            id,
            status: 'open',
            currency: params.line_items[0]?.price_data.currency ?? 'USD',
            amount: lines.reduce((sum, line) => sum + line.amount, 0n),
            lines,
            metadata: { ...params.metadata },
            paymentMetadata: { ...params.payment_intent_data?.metadata },
            applicationFee:
              params.payment_intent_data?.application_fee_amount === undefined
                ? null
                : BigInt(params.payment_intent_data.application_fee_amount),
            clientReferenceId: params.client_reference_id ?? null,
            expiresAt: params.expires_at ?? Math.floor(Date.now() / 1000) + 86_400,
            intentId: null,
            clientSecret: `${id}_secret_fixture`,
          };
          sessions.set(id, session);
          if (idempotencyKey) sessionsByKey.set(idempotencyKey, id);
          if (state.acceptThenTimeout) {
            state.acceptThenTimeout = false;
            return Promise.reject(new Error('gateway response lost after acceptance'));
          }
          return Promise.resolve(renderSession(session));
        },
        retrieve: (id: string) => Promise.resolve(renderSession(sessionOf(id))),
        expire: (id: string, _params: unknown, _options?: IdempotencyOptions) => {
          state.expireCalls.push(id);
          const session = sessionOf(id);
          const current = session.intentId ? intentOf(session.intentId) : undefined;
          if (current && (current.status === 'processing' || current.status === 'succeeded')) {
            return Promise.reject(
              refusal('the payer is already paying this session', 'checkout_session_not_open'),
            );
          }
          if (current) current.status = 'canceled';
          session.status = 'expired';
          return Promise.resolve(renderSession(session));
        },
      },
    },
    paymentIntents: {
      create: (
        params: {
          amount: string;
          currency: string;
          metadata?: Record<string, string>;
          rail?: string;
          network?: string;
          connected_account?: string;
        },
        options?: IdempotencyOptions,
      ) => {
        const idempotencyKey = options?.idempotencyKey;
        state.intentCalls.push({ params, idempotencyKey });
        const existing = idempotencyKey ? intentsByKey.get(idempotencyKey) : undefined;
        if (existing) {
          return Promise.resolve(renderIntent(intentOf(existing), { clientAction: true }));
        }
        const onBehalf = params.rail === 'faircoin' ? params.connected_account : undefined;
        if (params.rail === 'faircoin') {
          if (state.faircoinCreateRefusal) {
            return Promise.reject(
              new PeableInvalidRequestError('refused', {
                statusCode: 409,
                code: state.faircoinCreateRefusal,
              }),
            );
          }
          const seller = onBehalf ? accountOf(onBehalf) : undefined;
          if (seller?.faircoin?.status !== 'active') {
            return Promise.reject(
              new PeableInvalidRequestError('seller not ready', {
                statusCode: 409,
                code: 'account_not_ready',
              }),
            );
          }
        }
        const id = nextId('pi');
        const intent: FakeIntent = {
          id,
          ...(onBehalf && params.network
            ? {
                faircoin: {
                  connectedAccount: onBehalf,
                  network: params.network,
                  address: `tFair${id}`,
                },
              }
            : {}),
          status: params.rail === 'faircoin' ? 'requires_action' : 'requires_payment_method',
          amount: BigInt(params.amount),
          currency: params.currency,
          refunded: 0n,
          metadata: { ...params.metadata },
          clientSecret: `${id}_secret_fixture`,
          payerSecret: `${id}_payer_secret_fixture`,
        };
        intents.set(id, intent);
        if (idempotencyKey) intentsByKey.set(idempotencyKey, id);
        if (state.acceptThenTimeout) {
          state.acceptThenTimeout = false;
          state.faircoinConfigurationReason = null;
          state.faircoinCreateRefusal = null;
          return Promise.reject(new Error('gateway response lost after acceptance'));
        }
        return Promise.resolve(renderIntent(intent, { clientAction: true }));
      },
      retrieve: (id: string) => {
        state.retrieves.push(id);
        if (state.unreadableIntents.has(id)) {
          return Promise.reject(new Error(`the gateway is unreachable for ${id}`));
        }
        return Promise.resolve(renderIntent(intentOf(id), { clientAction: true }));
      },
      cancel: (id: string, _params: unknown, options?: IdempotencyOptions) => {
        state.cancelCalls.push(id);
        const existing = replay(options?.idempotencyKey);
        if (existing) return Promise.resolve(existing);
        const intent = intentOf(id);
        if (intent.status === 'succeeded') {
          return Promise.reject(
            refusal(
              'A succeeded payment intent cannot be canceled.',
              'payment_intent_unexpected_state',
            ),
          );
        }
        intent.status = 'canceled';
        return Promise.resolve(
          remember(options?.idempotencyKey, renderIntent(intent, { clientAction: false })),
        );
      },
    },
    refunds: {
      create: (
        params: {
          payment_intent: string;
          external_ref?: string;
          amount?: string;
          refund_application_fee?: boolean;
        },
        options?: IdempotencyOptions,
      ) => {
        state.refundCalls.push({ params, idempotencyKey: options?.idempotencyKey });
        const existing = replay(options?.idempotencyKey);
        if (existing) return Promise.resolve(existing);
        if (state.refundFailures.has(params.payment_intent)) {
          return Promise.reject(
            refusal('This payment has already been refunded.', 'charge_already_refunded'),
          );
        }
        const intent = intentOf(params.payment_intent);
        const amount = BigInt(params.amount ?? minor(intent.amount - intent.refunded));
        intent.refunded += amount;
        const refund: FakeRefund = {
          id: nextId('re'),
          intentId: intent.id,
          amount,
          currency: intent.currency,
          status: 'succeeded',
          externalRef: params.external_ref ?? null,
          origin: 'merchant',
          failureCode: null,
        };
        refunds.set(refund.id, refund);
        return Promise.resolve(remember(options?.idempotencyKey, renderRefund(refund)));
      },
      retrieve: (id: string) => {
        const refund = refunds.get(id);
        if (!refund) return Promise.reject(refusal(`No such refund: '${id}'`, 'resource_missing'));
        return Promise.resolve(renderRefund(refund));
      },
      /**
       * What the refund took off the platform balance: its amount at the
       * charge's settlement rate, `unknown` once it failed or was canceled.
       */
      refundSettlement: (id: string) => {
        const refund = refunds.get(id);
        if (!refund) return Promise.reject(refusal(`No such refund: '${id}'`, 'resource_missing'));
        const references = { payment_intent: refund.intentId, refund: refund.id, dispute: null };
        if (refund.status === 'failed' || refund.status === 'canceled') {
          return Promise.resolve(unknownSettlement(references));
        }
        const rate = intentOf(refund.intentId).settlementRate;
        const gross =
          rate === undefined ? refund.amount : BigInt(Math.round(Number(refund.amount) * rate));
        return Promise.resolve({
          object: 'settlement',
          livemode: false,
          ...references,
          status: refund.status === 'succeeded' ? 'available' : 'pending',
          gross: minor(gross),
          fee: '0',
          net: `-${minor(gross)}`,
          currency: refund.currency,
          available_on: Math.floor(Date.now() / 1000),
          exchange_rate: rate ?? null,
        });
      },
      listForPaymentIntent: (intentId: string) => {
        const intent = intentOf(intentId);
        return Promise.resolve({
          object: 'list',
          data: [],
          has_more: false,
          remaining_refundable: minor(intent.amount - intent.refunded),
        });
      },
    },
    paymentMethodConfigurations: {
      list: () =>
        Promise.resolve({
          object: 'list',
          has_more: false,
          data: [
            {
              id: 'pmc_fixture',
              is_default: true,
              faircoin: {
                available: state.faircoinConfigurationReason === null,
                unavailable_reason: state.faircoinConfigurationReason,
              },
            },
          ],
        }),
    },
    connectedAccounts: {
      create: (
        params: {
          external_ref: string;
          country?: string;
          business_type?: string;
          tos_acceptance?: {
            accepted: true;
            terms_version: string;
            date?: number;
            ip?: string;
            user_agent?: string;
          };
          faircoin?: { network: string; oxy_user_id: string };
        },
        options?: IdempotencyOptions,
      ) => {
        state.accountCalls.push({ params, idempotencyKey: options?.idempotencyKey });
        // The gateway converges on `external_ref`, whatever the key says — and
        // the same call ADDS a half the account does not have yet (ADR 0019 D2).
        const existing = [...accounts.values()].find(
          (account) => account.externalRef === params.external_ref,
        );
        if (existing) {
          if (params.faircoin) {
            if (
              existing.faircoin &&
              (existing.faircoin.network !== params.faircoin.network ||
                existing.faircoin.oxyUserId !== params.faircoin.oxy_user_id)
            ) {
              return Promise.reject(
                new PeableInvalidRequestError('a different FairCoin half', { statusCode: 409 }),
              );
            }
            existing.faircoin ??= {
              network: params.faircoin.network,
              oxyUserId: params.faircoin.oxy_user_id,
              status: 'pending',
              registeredAt: null,
            };
          }
          if (params.country && existing.cardOpened === false) {
            existing.cardOpened = true;
            existing.country = params.country.toUpperCase();
          }
          // On an open account a `tos_acceptance` records a newer acceptance.
          if (params.tos_acceptance) existing.termsVersion = params.tos_acceptance.terms_version;
          return Promise.resolve(renderAccount(existing));
        }
        if (params.faircoin && params.country === undefined) {
          const account: FakeAccount = {
            id: nextId('ca'),
            externalRef: params.external_ref,
            country: '',
            defaultCurrency: null,
            payable: false,
            payoutsEnabled: false,
            chargesEnabled: false,
            transfersCapability: null,
            currentlyDue: [],
            eventuallyDue: [],
            pastDue: [],
            pendingVerification: [],
            disabledReason: null,
            cardOpened: false,
            faircoin: {
              network: params.faircoin.network,
              oxyUserId: params.faircoin.oxy_user_id,
              status: 'pending',
              registeredAt: null,
            },
          };
          accounts.set(account.id, account);
          return Promise.resolve(renderAccount(account));
        }
        const country = (params.country ?? '').toUpperCase();
        if (state.refusedCountries.has(country)) {
          return Promise.reject(
            new PeableInvalidRequestError(`cannot open a card account in ${country}`, {
              statusCode: 400,
              code: 'parameter_invalid',
              param: 'country',
            }),
          );
        }
        const account: FakeAccount = {
          id: nextId('ca'),
          externalRef: params.external_ref,
          country,
          defaultCurrency: null,
          payable: false,
          payoutsEnabled: false,
          chargesEnabled: false,
          transfersCapability: 'inactive',
          currentlyDue: ['business_profile.url', 'external_account', 'tos_acceptance.date'],
          eventuallyDue: ['business_profile.url', 'external_account', 'tos_acceptance.date'],
          pastDue: [],
          pendingVerification: [],
          disabledReason: 'requirements.past_due',
          ...(params.tos_acceptance ? { termsVersion: params.tos_acceptance.terms_version } : {}),
        };
        accounts.set(account.id, account);
        return Promise.resolve(renderAccount(account));
      },
      retrieve: (id: string) => Promise.resolve(renderAccount(accountOf(id))),
      refresh: (id: string) => Promise.resolve(renderAccount(accountOf(id))),
      createAccountLink: (id: string, params: Record<string, unknown>) => {
        accountOf(id);
        state.linkCalls.push({ accountId: id, params });
        return Promise.resolve({
          object: 'account_link',
          livemode: false,
          url: `https://connect.peable.test/onboarding/${id}/${String(state.linkCalls.length)}`,
          expires_at: Math.floor(Date.now() / 1000) + 300,
        });
      },
    },
    disputes: {
      retrieve: (id: string) => {
        const dispute = disputes.get(id);
        if (!dispute) {
          return Promise.reject(refusal(`No such dispute: '${id}'`, 'resource_missing'));
        }
        return Promise.resolve(renderDispute(dispute));
      },
      /** The dispute's withdrawal from the balance, or `unknown` for an inquiry. */
      settlement: (id: string) => {
        const dispute = disputes.get(id);
        if (!dispute) {
          return Promise.reject(refusal(`No such dispute: '${id}'`, 'resource_missing'));
        }
        const references = { payment_intent: dispute.intentId, refund: null, dispute: dispute.id };
        if (!dispute.withdrawal) return Promise.resolve(unknownSettlement(references));
        const { gross, fee } = dispute.withdrawal;
        return Promise.resolve({
          object: 'settlement',
          livemode: false,
          ...references,
          status: 'available',
          gross: minor(gross),
          fee: minor(fee),
          net: `-${minor(gross + fee)}`,
          currency: dispute.currency,
          available_on: Math.floor(Date.now() / 1000),
          exchange_rate: null,
        });
      },
    },
    payouts: {
      retrieve: (id: string, _params: unknown, options?: { peableAccount?: string }) => {
        const payout = payouts.get(id);
        // A payout belongs to the SELLER's account: read as anyone else, the
        // gateway answers that it does not exist.
        if (!payout || options?.peableAccount !== payout.account) {
          return Promise.reject(refusal(`No such payout: '${id}'`, 'resource_missing'));
        }
        return Promise.resolve(renderPayout(payout));
      },
    },
    transfers: {
      create: (
        params: { payment_intent: string; connected_account: string; amount: string },
        options?: IdempotencyOptions,
      ) => {
        state.transferCalls.push({ params, idempotencyKey: options?.idempotencyKey });
        const existing = replay(options?.idempotencyKey);
        if (existing) return Promise.resolve(existing);
        const transfer: FakeTransfer = {
          id: nextId('tr'),
          intentId: params.payment_intent,
          connectedAccount: params.connected_account,
          amount: BigInt(params.amount),
          reversed: 0n,
        };
        transfers.set(transfer.id, transfer);
        return Promise.resolve(remember(options?.idempotencyKey, renderTransfer(transfer)));
      },
      reverse: (
        transferId: string,
        params: { amount?: string; external_ref?: string },
        options?: IdempotencyOptions,
      ) => {
        state.reversalCalls.push({ transferId, params, idempotencyKey: options?.idempotencyKey });
        const existing = replay(options?.idempotencyKey);
        if (existing) return Promise.resolve(existing);
        if (state.reversalFailures.has(transferId)) {
          return Promise.reject(
            refusal(
              'Insufficient funds in the connected account to complete this reversal.',
              'balance_insufficient',
            ),
          );
        }
        const transfer = transfers.get(transferId);
        if (!transfer) {
          return Promise.reject(refusal(`No such transfer: '${transferId}'`, 'resource_missing'));
        }
        transfer.reversed += BigInt(params.amount ?? minor(transfer.amount - transfer.reversed));
        return Promise.resolve(
          remember(options?.idempotencyKey, {
            ...renderTransfer(transfer),
            reversal: { id: nextId('trr'), object: 'transfer_reversal' },
          }),
        );
      },
    },
  };

  const gateway = {
    state,

    /** Register an intent the gateway already holds (a payment opened elsewhere). */
    putIntent(
      intent: Omit<FakeIntent, 'refunded' | 'metadata' | 'clientSecret'> &
        Partial<Pick<FakeIntent, 'refunded' | 'metadata' | 'clientSecret'>>,
    ): FakeIntent {
      const stored: FakeIntent = {
        ...intent,
        refunded: intent.refunded ?? 0n,
        metadata: intent.metadata ?? {},
        clientSecret: intent.clientSecret ?? `${intent.id}_secret_fixture`,
      };
      intents.set(stored.id, stored);
      return stored;
    },

    /** The gateway's record of one checkout session. */
    session(id: string): FakeSession {
      return sessionOf(id);
    },

    /**
     * The PAYER confirming a session in Peable's sheet with `method`: a payment
     * for the order is created carrying `payment_intent_data.metadata`, and
     * becomes the session's current one; a previous unpaid one is cancelled (the
     * payer switched). FairCoin pays every seller its line's share, one output
     * each (Peable ADR 0021 D6). Confirming the same method again answers the
     * same payment.
     */
    confirmSession(sessionId: string, method: 'card' | 'faircoin'): FakeIntent {
      const session = sessionOf(sessionId);
      const previous = session.intentId ? intentOf(session.intentId) : undefined;
      if (previous && (previous.faircoin ? 'faircoin' : 'card') === method) return previous;
      if (previous && previous.status !== 'succeeded') previous.status = 'canceled';
      const id = nextId('pi');
      const intent: FakeIntent = {
        id,
        status: method === 'faircoin' ? 'requires_action' : 'requires_payment_method',
        // A fiat order's FairCoin is quoted; the fake prices 1 FAIR base unit per minor unit.
        amount: session.amount,
        currency: method === 'faircoin' ? 'FAIR' : session.currency,
        refunded: 0n,
        metadata: { ...session.paymentMetadata },
        clientSecret: `${id}_secret_fixture`,
        payerSecret: `${id}_payer_secret_fixture`,
        ...(method === 'card' && session.lines[0]?.connectedAccount
          ? {
              direct: {
                connectedAccount: session.lines[0].connectedAccount,
                // The platform's own fee when it supplied one (never above the
                // charge); otherwise Peable's default, 2% rounded half up.
                applicationFee:
                  session.applicationFee ?? (session.amount * 200n + 5_000n) / 10_000n,
              },
            }
          : {}),
        ...(method === 'faircoin'
          ? {
              faircoin: {
                connectedAccount:
                  session.lines.length === 1 ? (session.lines[0]?.connectedAccount ?? null) : null,
                network: 'testnet',
                address: `tFair${id}_0`,
                outputs: session.lines.map((line, index) => ({
                  address: `tFair${id}_${String(index)}`,
                  amount: line.amount,
                  connectedAccount: line.connectedAccount ?? '',
                })),
              },
            }
          : {}),
      };
      intents.set(id, intent);
      session.intentId = id;
      return intent;
    },

    /** A quoted FairCoin payment lapsed: cancelled, and the session forgets it. */
    lapseSessionPayment(sessionId: string): void {
      const session = sessionOf(sessionId);
      if (session.intentId) intentOf(session.intentId).status = 'canceled';
      session.intentId = null;
    },

    /** A signed delivery about one session, rendered as it is now. */
    sessionDelivery(input: { eventId: string; type: string; sessionId: string; secret: string }): {
      payload: Buffer;
      signature: string;
    } {
      return gateway.objectDelivery({
        eventId: input.eventId,
        type: input.type,
        object: renderSession(sessionOf(input.sessionId)),
        secret: input.secret,
      });
    },

    /** The gateway's record of one intent; throws for one it never made. */
    intent(id: string): FakeIntent {
      return intentOf(id);
    },

    /** The gateway's record of one connected account; throws for one it never opened. */
    account(id: string): FakeAccount {
      return accountOf(id);
    },

    /** Every refund the gateway holds for one intent, oldest first. */
    refundsOf(intentId: string): FakeRefund[] {
      return [...refunds.values()].filter((refund) => refund.intentId === intentId);
    },

    /** A refund made at the ACQUIRER, which Peable imported (`origin: 'provider'`). */
    putProviderRefund(input: { intentId: string; amount: bigint }): FakeRefund {
      const intent = intentOf(input.intentId);
      const refund: FakeRefund = {
        id: nextId('re'),
        intentId: intent.id,
        amount: input.amount,
        currency: intent.currency,
        status: 'succeeded',
        externalRef: null,
        origin: 'provider',
        failureCode: null,
      };
      intent.refunded += input.amount;
      refunds.set(refund.id, refund);
      return refund;
    },

    /** A bank rejected a refund after the fact (`refund.failed`). */
    failRefund(id: string, failureCode: string): FakeRefund {
      const refund = refunds.get(id);
      if (!refund) throw new Error(`no such fake refund ${id}`);
      refund.status = 'failed';
      refund.failureCode = failureCode;
      return refund;
    },

    /**
     * Open or move a dispute — the network's side. `withdrawal: null` is an
     * inquiry; a chargeback withdraws its principal and the dispute fee.
     */
    putDispute(input: Omit<FakeDispute, 'currency'> & { currency?: string }): FakeDispute {
      const dispute: FakeDispute = { currency: 'EUR', ...input };
      disputes.set(dispute.id, dispute);
      return dispute;
    },

    /** The gateway's record of one dispute; throws for one it never opened. */
    dispute(id: string): FakeDispute {
      const dispute = disputes.get(id);
      if (!dispute) throw new Error(`no such fake dispute ${id}`);
      return dispute;
    },

    /** A payout the acquirer made from a seller's balance, mirrored by Peable. */
    putPayout(input: Omit<FakePayout, 'id'>): FakePayout {
      const payout: FakePayout = { id: nextId('po'), ...input };
      payouts.set(payout.id, payout);
      return payout;
    },

    /** The seller finished the hosted flow and the acquirer enabled everything. */
    completeOnboarding(id: string, defaultCurrency = 'EUR'): void {
      Object.assign(accountOf(id), {
        defaultCurrency,
        payable: true,
        payoutsEnabled: true,
        chargesEnabled: true,
        transfersCapability: 'active',
        currentlyDue: [],
        eventuallyDue: [],
        pastDue: [],
        pendingVerification: [],
        disabledReason: null,
      } satisfies Partial<FakeAccount>);
    },

    /**
     * An account opened for DIRECT charges, finished: it can take cards and be paid out,
     * and carries NO transfers capability and is not `payable` in the transfer sense
     * (ADR 0022 D8) — the shape whose readiness the platform-charge rule denied.
     */
    completeDirectOnboarding(id: string, defaultCurrency = 'USD'): void {
      Object.assign(accountOf(id), {
        defaultCurrency,
        payable: false,
        payoutsEnabled: true,
        chargesEnabled: true,
        transfersCapability: null,
        cardPaymentsCapability: 'active',
        currentlyDue: [],
        eventuallyDue: [],
        pastDue: [],
        pendingVerification: [],
        disabledReason: null,
      } satisfies Partial<FakeAccount>);
    },

    /** Change what the acquirer reports for one account (a later restriction, a review). */
    updateAccount(id: string, patch: Partial<Omit<FakeAccount, 'id' | 'externalRef'>>): void {
      Object.assign(accountOf(id), patch);
    },

    /**
     * A signed delivery about any object, as the gateway would send it — the
     * object already rendered (e.g. {@link renderAccount}).
     */
    objectDelivery(input: {
      eventId: string;
      type: string;
      object: Record<string, unknown>;
      secret: string;
    }): { payload: Buffer; signature: string } {
      const created = Math.floor(Date.now() / 1000);
      const payload = JSON.stringify({
        id: input.eventId,
        object: 'event',
        api_version: PEABLE_API_VERSION,
        livemode: false,
        type: input.type,
        created,
        request: { id: null, idempotency_key: null },
        data: { object: input.object },
      });
      return {
        payload: Buffer.from(payload, 'utf8'),
        signature: signPeablePayload(payload, input.secret, created),
      };
    },

    /** The buyer confirmed and the acquirer captured (ADR 0001 D3: immediately). */
    succeed(id: string): void {
      const intent = intentOf(id);
      intent.status = 'succeeded';
      intent.declined = false;
    },

    /** A declined attempt: back to `requires_payment_method`, still payable. */
    decline(id: string): void {
      const intent = intentOf(id);
      intent.status = 'requires_payment_method';
      intent.declined = true;
    },

    /**
     * A signed delivery about one intent, as the gateway would send it: the
     * intent's CURRENT rendering, no client action, signed with
     * {@link signPeablePayload}.
     */
    intentDelivery(input: { eventId: string; type: string; intentId: string; secret: string }): {
      payload: Buffer;
      signature: string;
    } {
      return gateway.objectDelivery({
        eventId: input.eventId,
        type: input.type,
        object: renderIntent(intentOf(input.intentId), { clientAction: false }),
        secret: input.secret,
      });
    },

    /** Forget every object and every recorded call — between cases, never mid-case. */
    reset(): void {
      intents.clear();
      transfers.clear();
      accounts.clear();
      refunds.clear();
      disputes.clear();
      payouts.clear();
      sessions.clear();
      sessionsByKey.clear();
      state.sessionCalls.length = 0;
      state.expireCalls.length = 0;
      intentsByKey.clear();
      byKey.clear();
      state.intentCalls.length = 0;
      state.cancelCalls.length = 0;
      state.retrieves.length = 0;
      state.refundCalls.length = 0;
      state.transferCalls.length = 0;
      state.reversalCalls.length = 0;
      state.accountCalls.length = 0;
      state.linkCalls.length = 0;
      state.refusedCountries.clear();
      state.refundFailures.clear();
      state.reversalFailures.clear();
      state.unreadableIntents.clear();
      state.acceptThenTimeout = false;
      state.refuseSessionFor = null;
    },

    /**
     * The `services/payments/peable/client.js` module, mocked: the real
     * transport constants and a client that is this fake.
     *
     * The cast is the one place the fake meets the SDK's type: it implements
     * only the methods `PeablePaymentProvider` calls, which is the point — a
     * method the adapter starts calling that is not here fails loudly as
     * `is not a function` rather than reaching a network.
     */
    /** The SELLER confirming FairCoin on Peable's page (ADR 0019 D2): the half goes active. */
    confirmFaircoin(accountId: string) {
      const account = accountOf(accountId);
      if (!account.faircoin) throw new Error(`${accountId} has no FairCoin half`);
      account.faircoin.status = 'active';
      account.faircoin.registeredAt = Math.floor(Date.now() / 1000);
    },

    clientModule() {
      return {
        PEABLE_TRANSPORT: { timeout: 20_000, maxNetworkRetries: 0 } as const,
        createPeableClient: (): Peable => client as unknown as Peable,
      };
    },
  };
  return gateway;
}

/** The gateway one suite holds. */
export type FakePeableGateway = ReturnType<typeof createFakePeableGateway>;
