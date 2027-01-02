/**
 * The Peable rail (ADR 0009 D13).
 *
 * Mercaria's card payments go through the Oxy gateway rather than to Stripe
 * directly. Everything that makes Mercaria a marketplace stays here — the
 * split, the fee snapshot, the ledger, readiness, reconciliation (D14) — and
 * this adapter does one thing: it turns a `PaymentProvider` call into a gateway
 * request and a gateway answer back into Mercaria's vocabulary.
 *
 * ## Peable is never asked to split anything
 *
 * A transfer carries an amount Mercaria computed. The gateway does not know
 * what a marketplace fee is and must not learn — ADR 0001 insists the split has
 * exactly one definition, and a gateway that computed it would be a second.
 *
 * ## Money crosses the boundary as a canonical integer STRING
 *
 * Mercaria's `Money.amount` is a JS `number` of minor units; the gateway's
 * contract is a `string`, because it works in unbounded `bigint`. The
 * conversion is `amounts.ts`, the one place either direction is written, and
 * it REFUSES anything that is not a safe non-negative integer rather than
 * rounding — an amount that silently loses precision is a charge nobody
 * authorised.
 *
 * ## What this rail cannot do, and says so out loud
 *
 * `authorize` and `capture` both THROW, for two reasons. Returning a read from
 * either would report success for an operation that did nothing, so a caller
 * that genuinely needed a capture would never learn it had not happened. The
 * contract suite pins it.
 *
 *  - **Capture is immediate** (ADR 0001 D3, inherited by ADR 0009). The gateway
 *    captures on the buyer's confirmation, so there is no second step to take.
 *  - **Authorization is the buyer's**, performed client-side with Peable's payer
 *    SDK against the gateway PaymentIntent's own `client_secret`, with a payment
 *    method Mercaria never sees.
 */

import type { CurrencyCode, PaymentStatus, TransferStatus } from '@mercaria/shared-types';
import {
  FIAT_CURRENCY_CODES,
  type FiatCurrencyCode,
  type PaymentIntent,
  type PaymentIntentStatus,
  type Peable,
} from '@peable.to/sdk';
import { PaymentProviderError } from '../provider.js';
import type {
  CheckoutSessionProvider,
  CreatePaymentRequest,
  OpenCheckoutSessionRequest,
  ProviderCheckoutSession,
  PaymentProviderStage,
  CreateTransferRequest,
  PaymentOperationRequest,
  PaymentProvider,
  ProviderEventEnvelope,
  ProviderEventInput,
  ProviderPaymentResult,
  ProviderRefundResult,
  ProviderTransferResult,
  ProviderTransferReversalResult,
  RefundRequest,
  ResumablePaymentProvider,
  ReverseTransferRequest,
  SettlingPaymentProvider,
} from '../provider.js';
import { createPeableClient } from './client.js';
import { fromGatewayAmount, toGatewayAmount } from './amounts.js';
import { callPeable } from './errors.js';
import { settledMovement, type SettledMovement } from './settlement.js';
import { verifyPeableSignature } from './verify.js';

/** The gateway's transfer statuses, as the wire contract closes them. */
type GatewayTransferStatus = Awaited<ReturnType<Peable['transfers']['create']>>['status'];

/** A status this adapter has no Mercaria word for: permanent, and loud. */
function unmapped(stage: PaymentProviderStage, what: string): PaymentProviderError {
  return new PaymentProviderError({
    provider: 'peable',
    stage,
    message: `the Peable gateway reported an unmapped ${what}`,
    // PERMANENT: the same request returns the same unmapped status forever.
    // A retry would spin, and the fix is a code change here.
    retryable: false,
  });
}

/**
 * Where a `succeeded` payment stands once refunds are counted.
 *
 * The gateway's PaymentIntent stays `succeeded` for life (ADR 0019): money
 * coming back is `amount_refunded` — the sum of SUCCEEDED refunds — beside the
 * `amount_received` it is measured against. Compared as `bigint`, because both
 * are unbounded canonical integer strings.
 */
function refundedStatus(intent: PaymentIntent): PaymentStatus {
  const refunded = BigInt(intent.amount_refunded);
  if (refunded === 0n) return 'succeeded';
  return refunded >= BigInt(intent.amount_received) ? 'refunded' : 'partially_refunded';
}

/**
 * The gateway's PaymentIntent, mapped onto Mercaria's payment status.
 *
 * TOTAL over the contract's status set — a status the gateway adds later is a
 * compile error here rather than a settled payment that stays unpaid.
 */
export function toPaymentStatus(intent: PaymentIntent, stage: PaymentProviderStage): PaymentStatus {
  const status: PaymentIntentStatus = intent.status;
  switch (status) {
    // A card intent waits for its payment method twice: before the buyer has
    // been shown a form (`created`, NOT `processing` — that would make every
    // abandoned checkout look like money on its way), and after a declined
    // attempt, which returns it here with `last_payment_error` set. The second
    // is Mercaria's `failed`, which the buyer can still recover from.
    case 'requires_payment_method':
      return intent.last_payment_error ? 'failed' : 'created';
    case 'requires_confirmation':
      return 'created';
    // The SCA challenge, kept distinct because the checkout has a screen for it.
    // On the chain rail it is the payer's step too: send the coins, which that
    // rail's own screen shows (the chain adapter shares this mapping).
    case 'requires_action':
      return 'requires_action';
    case 'processing':
      return 'processing';
    case 'succeeded':
      return refundedStatus(intent);
    case 'canceled':
      return 'canceled';
    // ADR 0001 D3 captures immediately, so a held authorization is a
    // configuration mistake this code must not paper over with a status.
    case 'requires_capture':
      throw unmapped(stage, `status '${status}'`);
    default: {
      const exhaustive: never = status;
      throw unmapped(stage, `status '${String(exhaustive)}'`);
    }
  }
}

/** The card rail charges fiat only; which fiat is the gateway's own vocabulary. */
function isCardCurrency(currency: CurrencyCode): currency is CurrencyCode & FiatCurrencyCode {
  return (FIAT_CURRENCY_CODES as readonly string[]).includes(currency);
}

/** The gateway's transfer statuses, mapped onto Mercaria's. Total, as above. */
function toTransferStatus(status: GatewayTransferStatus): TransferStatus {
  switch (status) {
    case 'pending':
      return 'pending';
    case 'paid':
      return 'paid';
    case 'reversed':
    case 'partially_reversed':
      return 'reversed';
    case 'failed':
      return 'failed';
    default: {
      const exhaustive: never = status;
      throw unmapped('transfer', `transfer status '${String(exhaustive)}'`);
    }
  }
}

/**
 * What the buyer's client is handed for this intent, if it can still be paid.
 *
 * `client_action` is present only on a create's answer and a single merchant
 * retrieve of a card payment that can still be paid — never on a list or an
 * event — so it is what says "payable". But its `value` is the ACQUIRER's
 * confirmation secret, and that is not what a payer gets: Peable's payer SDK is
 * given the gateway's own PaymentIntent (`intent.id`) and ITS `client_secret`,
 * and exchanges them for the acquirer credential itself
 * (`POST /v1/payment_intents/:id/client_action`), with success decided by the
 * gateway. Handing out the acquirer secret would let a client confirm around
 * the gateway and would tie the storefront to whichever acquirer Peable uses.
 */
function payerAction(intent: PaymentIntent): ProviderPaymentResult['clientAction'] {
  const action = intent.client_action;
  if (!action) return undefined;
  return action.kind === 'client_secret'
    ? { kind: 'client_secret', value: intent.client_secret }
    : { kind: action.kind, value: action.value };
}

function toResult(intent: PaymentIntent, stage: PaymentProviderStage): ProviderPaymentResult {
  const clientAction = payerAction(intent);
  return {
    providerObjectId: intent.id,
    status: toPaymentStatus(intent, stage),
    ...(clientAction ? { clientAction } : {}),
    // Peable's own fee on a direct charge, as a canonical integer string.
    ...(intent.application_fee_amount
      ? { applicationFeeMinor: BigInt(intent.application_fee_amount) }
      : {}),
  };
}

/**
 * A refusal for an operation this rail structurally does not have.
 *
 * Non-retryable, because an operation a rail does not HAVE is not a transient
 * condition and retrying one burns the outbox's attempts against a wall.
 */
function unsupported(stage: PaymentProviderStage, reason: string): PaymentProviderError {
  return new PaymentProviderError({ provider: 'peable', stage, message: reason, retryable: false });
}

export class PeablePaymentProvider
  implements
    PaymentProvider,
    SettlingPaymentProvider,
    ResumablePaymentProvider,
    CheckoutSessionProvider
{
  readonly id = 'peable' as const;
  private readonly client: Peable;
  constructor(client: Peable = createPeableClient()) {
    this.client = client;
  }
  async createPayment(request: CreatePaymentRequest): Promise<ProviderPaymentResult> {
    const currency = request.amount.currency;
    if (!isCardCurrency(currency))
      throw unsupported('createPayment', 'Currency is not supported by the Peable card rail.');
    const intent = await callPeable('createPayment', () =>
      this.client.paymentIntents.create(
        {
          rail: 'card',
          amount: toGatewayAmount(request.amount, 'createPayment'),
          currency,
          // Card only, named here rather than left to the merchant's payment
          // method configuration: ADR 0001 D3 excludes every asynchronous
          // method (SEPA, iDEAL, Bancontact, EPS), and the payer's Payment
          // Element renders whatever the intent offers. Wallets are `card`.
          payment_method_types: ['card'],
          metadata: {
            ...request.metadata,
            mercaria_payment_id: request.paymentId,
            mercaria_checkout_group_id: request.checkoutGroupId,
          },
        },
        { idempotencyKey: request.idempotencyKey },
      ),
    );
    return toResult(intent, 'createPayment');
  }

  /**
   * ONE checkout session: a line per order, each naming its seller, embedded in
   * Peable's sheet. Which methods the order offers is Peable's (ADR 0021 says
   * which). The payer chooses; Mercaria learns which from the gateway's events.
   *
   * What a session IS depends on who it names (ADR 0022, Peable ADR 0015 §2): a
   * card session names exactly ONE seller and the card is a DIRECT charge on that
   * seller's own account — Peable stores the account on the payment and applies it
   * to the charge, its refunds, disputes and settlement reads, so this request
   * carries no account header, no `on_behalf_of` and no fee (Peable computes its
   * own and refuses a caller's). A session that offers no card may name several
   * sellers, paid in one transaction. The caller groups a card cart by seller
   * BEFORE asking.
   */
  async openCheckoutSession(request: OpenCheckoutSessionRequest): Promise<ProviderCheckoutSession> {
    const requested = request.currency;
    const currency =
      requested === 'FAIR' ? requested : isCardCurrency(requested) ? requested : null;
    if (currency === null) {
      throw unsupported('createPayment', 'Currency is not supported by the Peable checkout.');
    }
    const session = await callPeable('createPayment', () =>
      this.client.checkout.sessions.create(
        {
          mode: 'payment',
          ui_mode: 'embedded',
          contact_collection: request.contactCollection,
          line_items: request.lines.map((line) => ({
            price_data: {
              currency,
              unit_amount: toGatewayAmount(
                { amount: line.amountMinor, currency: request.currency },
                'createPayment',
              ),
              product_data: { name: line.name },
            },
            quantity: 1,
            connected_account: line.providerAccountId,
          })),
          client_reference_id: request.paymentId,
          metadata: {
            mercaria_payment_id: request.paymentId,
            mercaria_checkout_group_id: request.checkoutGroupId,
          },
          payment_intent_data: {
            metadata: {
              ...request.metadata,
              mercaria_payment_id: request.paymentId,
              mercaria_checkout_group_id: request.checkoutGroupId,
            },
            // A direct card charge's fee is Mercaria's to state (ADR 0022 D5): an
            // integer string in the session's currency, never above its total.
            // Stated whenever the caller states one — ZERO included: Peable applies its own
            // default (2% of the whole charge) only when none is sent, and "0" takes no fee.
            ...(request.applicationFeeMinor !== undefined
              ? {
                  application_fee_amount: toGatewayAmount(
                    { amount: request.applicationFeeMinor, currency: request.currency },
                    'createPayment',
                  ),
                }
              : {}),
          },
          expires_at: request.expiresAt,
          ...(request.paymentMethodTypes
            ? { payment_method_types: [...request.paymentMethodTypes] }
            : {}),
          ...(request.customerEmail ? { customer_email: request.customerEmail } : {}),
        },
        { idempotencyKey: request.idempotencyKey },
      ),
    );
    return await this.toCheckoutSession(session);
  }

  async readCheckoutSession(sessionId: string): Promise<ProviderCheckoutSession> {
    const session = await callPeable('getStatus', () =>
      this.client.checkout.sessions.retrieve(sessionId),
    );
    return await this.toCheckoutSession(session);
  }

  async expireCheckoutSession(sessionId: string, idempotencyKey: string): Promise<void> {
    await callPeable('cancel', () =>
      this.client.checkout.sessions.expire(sessionId, {}, { idempotencyKey }),
    );
  }

  /** The session, with its CURRENT payment's rail read from the payment itself. */
  private async toCheckoutSession(
    session: Awaited<ReturnType<Peable['checkout']['sessions']['retrieve']>>,
  ): Promise<ProviderCheckoutSession> {
    if (!session.client_secret) {
      throw new PaymentProviderError({
        provider: 'peable',
        stage: 'getStatus',
        message: 'The gateway answered a checkout session with no client secret.',
        retryable: false,
      });
    }
    const reference = session.payment_intent;
    const intentId =
      reference === null ? null : typeof reference === 'string' ? reference : reference.id;
    const intent =
      intentId === null
        ? null
        : typeof reference === 'object' && reference !== null
          ? reference
          : await callPeable('getStatus', () => this.client.paymentIntents.retrieve(intentId));
    return {
      sessionId: session.id,
      clientSecret: session.client_secret,
      status: session.status,
      payment: intent ? { providerObjectId: intent.id, rail: intent.rail } : null,
    };
  }

  /** Not a step this rail has — see this file's docblock. */
  authorize(_request: PaymentOperationRequest): Promise<ProviderPaymentResult> {
    return Promise.reject(
      unsupported(
        'authorize',
        'Peable payments are authorized by the buyer, client-side, against the gateway client ' +
          'secret. There is no server-side authorization step and Mercaria never handles a ' +
          'payment method.',
      ),
    );
  }

  /** Not a step this rail has — ADR 0001 D3 captures immediately. */
  capture(_request: PaymentOperationRequest): Promise<ProviderPaymentResult> {
    return Promise.reject(
      unsupported(
        'capture',
        'Peable payments capture automatically on confirmation (ADR 0001 D3), so there is no ' +
          'separate capture. Read the payment with getStatus instead.',
      ),
    );
  }

  async cancel(request: PaymentOperationRequest): Promise<ProviderPaymentResult> {
    const intent = await callPeable('cancel', () =>
      this.client.paymentIntents.cancel(
        request.providerObjectId,
        // The one caller is the reservation sweep giving up on a checkout the
        // buyer never completed — the gateway's own word for its expiry.
        { cancellation_reason: 'abandoned' },
        { idempotencyKey: request.idempotencyKey },
      ),
    );
    return toResult(intent, 'getStatus');
  }

  async refund(request: RefundRequest): Promise<ProviderRefundResult> {
    const refund = await callPeable('refund', () =>
      this.client.refunds.create(
        {
          payment_intent: request.providerObjectId,
          external_ref: request.refundId,
          amount: toGatewayAmount(request.amount, 'refund'),
          ...(request.refundApplicationFee ? { refund_application_fee: true } : {}),
        },
        { idempotencyKey: request.idempotencyKey },
      ),
    );
    // Where the PAYMENT stands after this refund. Refunds are not intent
    // statuses (ADR 0019); the payment's refund budget is — `remaining_refundable`
    // counts pending refunds beside succeeded ones, so a full refund still in
    // flight already closes the payment.
    const refunds = await callPeable('refund', () =>
      this.client.refunds.listForPaymentIntent(request.providerObjectId, { limit: 1 }),
    );

    // What the refund took off the platform balance, in the SETTLEMENT
    // currency, read from the acquirer's own record of it. Absent — never
    // thrown — when Peable has no figure yet or cannot be read: the refund has
    // already been made, and a thrown permanent error here would record a
    // refund the buyer received as one the rail refused. The executor retries
    // a missing figure (`refund_settlement_unavailable`) instead.
    const platform = await this.refundPlatformFigure(refund.id, request.amount.currency);

    return {
      providerObjectId: refund.id,
      status: refunds.remaining_refundable === '0' ? 'refunded' : 'partially_refunded',
      // The REFUND's own lifecycle, which is a different question. A status this
      // adapter does not recognise becomes `pending` rather than `succeeded`:
      // reporting money returned that has not moved is the direction that
      // cannot be walked back.
      state:
        refund.status === 'succeeded'
          ? 'succeeded'
          : refund.status === 'failed'
            ? 'failed'
            : refund.status === 'canceled'
              ? 'canceled'
              : 'pending',
      ...(refund.failure_code ? { failureCode: refund.failure_code } : {}),
      ...(platform ? { platform: { amount: platform.amount, rate: platform.rate } } : {}),
    };
  }

  /** See {@link refund}: the settled figure of one refund, or `undefined`. */
  private async refundPlatformFigure(
    refundId: string,
    from: CurrencyCode,
  ): Promise<SettledMovement | undefined> {
    try {
      return settledMovement(await this.client.refunds.refundSettlement(refundId), from, 'refund');
    } catch {
      return undefined;
    }
  }

  async getStatus(providerObjectId: string): Promise<ProviderPaymentResult> {
    return this.readIntent(providerObjectId, 'getStatus');
  }

  /** One read, under whichever stage the caller is serving. */
  private async readIntent(
    providerObjectId: string,
    stage: PaymentProviderStage,
  ): Promise<ProviderPaymentResult> {
    const intent = await callPeable(stage, () =>
      this.client.paymentIntents.retrieve(providerObjectId),
    );
    return toResult(intent, stage);
  }

  /**
   * Re-read a payment Mercaria already created, client material and all.
   *
   * The whole point of `ResumablePaymentProvider`: a buyer returning to an
   * unpaid checkout the next day must be handed the payment that already funds
   * their orders, not a second one — and an idempotency key that has aged out
   * at the rail would produce exactly that second payment.
   */
  async resumePayment(providerObjectId: string): Promise<ProviderPaymentResult> {
    return this.readIntent(providerObjectId, 'getStatus');
  }

  async verifyEvent(input: ProviderEventInput): Promise<ProviderEventEnvelope> {
    return verifyPeableSignature(input);
  }

  // -------------------------------------------------------------------------
  // Settling
  // -------------------------------------------------------------------------

  async createTransfer(request: CreateTransferRequest): Promise<ProviderTransferResult> {
    const transfer = await callPeable('transfer', () =>
      this.client.transfers.create(
        {
          payment_intent: request.sourcePaymentObjectId,
          connected_account: request.destinationAccountId,
          external_ref: request.orderId,
          amount: toGatewayAmount(request.amount, 'transfer'),
        },
        { idempotencyKey: request.idempotencyKey },
      ),
    );
    return { providerObjectId: transfer.id, status: toTransferStatus(transfer.status) };
  }

  async reverseTransfer(request: ReverseTransferRequest): Promise<ProviderTransferReversalResult> {
    const transfer = await callPeable('transfer', () =>
      this.client.transfers.reverse(
        request.transferObjectId,
        {
          amount: toGatewayAmount(request.amount, 'transfer'),
          // The reversal's DURABLE identity. The caller's key is already one per
          // recovery (`trr:<refund>:<order>`, `trr:dispute:<dispute>:<order>`,
          // ADR 0001 D11), so it names this reversal at the gateway beyond the
          // 24-hour `Idempotency-Key` window — an amount is not an identity.
          external_ref: request.idempotencyKey,
        },
        { idempotencyKey: request.idempotencyKey },
      ),
    );

    // The CUMULATIVE total, read off the transfer — never this leg. A caller
    // deciding whether a transfer is fully reversed must not have to add up
    // legs it may not all have seen, and reporting this one would make a second
    // partial reversal look like the first.
    const total = fromGatewayAmount(transfer.amount_reversed, 'transfer');
    return { providerObjectId: transfer.reversal.id, totalReversedMinor: total };
  }
}
