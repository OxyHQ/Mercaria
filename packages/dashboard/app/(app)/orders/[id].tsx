import type React from 'react';
import { useState } from 'react';
import type { AccentTone } from '@oxy.so/bloom/theme';
import { Badge } from '@oxy.so/bloom/badge';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Head from 'expo-router/head';
import { Package, UserRound } from 'lucide-react-native';
import type { MerchantOrder, OrderItem, Refund, RefundProviderState } from '@mercaria/shared-types';
import {
  Text,
  PriceDisplay,
  formatDate,
  formatDateTime,
  formatRegionName,
  useColorScheme,
} from '@mercaria/ui';
import { Field } from '@oxy.so/bloom/field';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import { Button } from '@oxy.so/bloom/button';
import { Loading } from '@oxy.so/bloom/loading';
import { RefundDialog } from '@/components/orders/RefundDialog';
import { toast } from '@oxy.so/bloom/toast';
import { Screen } from '@/components/shell/Screen';
import { canRetainDetailData } from '@/lib/detail-query-state';
import { DetailContent } from '@/components/shell/DetailContent';
import { RequireStore } from '@/components/shell/RequireStore';
import { OrderStatusBadge, ORDER_STATUS_LABEL_KEYS } from '@/components/orders/OrderStatusBadge';
import { PickupDeskCard } from '@/components/orders/PickupDeskCard';
import { useOrder, usePatchOrderStatus, useOrderRefunds } from '@/lib/hooks/use-orders';
import { useActiveStoreContext } from '@/lib/hooks/use-stores';
import { useTranslation } from '@/lib/i18n';
import type { FulfillmentStatus } from '@/lib/api/orders';

export default function OrderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  return (
    <>
      <Head>
        <title>{t('orders.detail.documentTitle')}</title>
      </Head>
      <RequireStore permission="orders:read">
        {(storeId) => (
          <OrderDetailBody key={`${storeId}:${id}`} storeId={storeId} orderId={String(id)} />
        )}
      </RequireStore>
    </>
  );
}

function OrderDetailBody({ storeId, orderId }: { storeId: string; orderId: string }) {
  const router = useRouter();
  const { t } = useTranslation();
  const {
    data: cached,
    error,
    isPending,
    isFetching,
    isError,
    refetch,
  } = useOrder(storeId, orderId);
  const data = canRetainDetailData(error) ? cached : undefined;
  return (
    <Screen
      title={data?.orderNumber ?? t('orders.detail.title')}
      subtitle={t('orders.detail.subtitle')}
      action={
        <Button appearance="outline" material="flat" onPress={() => router.replace('/orders')}>
          {t('common.back')}
        </Button>
      }
    >
      <DetailContent
        testID="merchant-order-detail"
        hasData={Boolean(data)}
        pending={isPending}
        fetching={isFetching}
        error={isError}
        errorTitle={t('orders.detail.loadFailed')}
        onRetry={() => {
          void refetch();
        }}
      >
        {data ? (
          <OrderContent key={`${storeId}:${data.id}`} storeId={storeId} order={data} />
        ) : null}
      </DetailContent>
    </Screen>
  );
}

function OrderContent({ storeId, order }: { storeId: string; order: MerchantOrder }) {
  const { t, locale } = useTranslation();
  const { colors } = useColorScheme();
  return (
    <View className="gap-4">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <OrderStatusBadge status={order.status} />
        <Text className="text-xs text-muted-foreground">
          {formatDateTime(order.createdAt, locale)}
        </Text>
      </View>
      <View className="items-stretch gap-4 lg:flex-row lg:items-start">
        <View className="min-w-0 gap-4 lg:flex-1" testID="merchant-order-main">
          <ItemsCard items={order.items} />
          <TotalsCard order={order} />
          <MarketplaceFeeCard order={order} />
          {/* Collection is an existing handover path; it must remain distinct from shipping. */}
          <PickupDeskCard storeId={storeId} orderId={order.id} />
          <RefundsCard storeId={storeId} order={order} />
          <FulfillmentCard storeId={storeId} order={order} />
          <StatusHistoryCard order={order} />
        </View>
        <View className="min-w-0 gap-4 lg:w-72" testID="merchant-order-customer">
          <View className="gap-3 rounded-xl border border-border bg-white p-4 dark:bg-surface">
            <Text className="text-sm font-semibold text-foreground">
              {t('resourceList.customer')}
            </Text>
            <View className="flex-row items-center gap-3">
              <View className="h-9 w-9 items-center justify-center rounded-full bg-muted">
                <UserRound size={18} color={colors.mutedForeground} />
              </View>
              {/* MerchantBuyerLabel is the complete permitted identity projection. */}
              <Text className="min-w-0 flex-1 text-sm text-foreground">
                {order.buyer.displayLabel}
              </Text>
            </View>
          </View>
          <ShippingAddressCard order={order} />
        </View>
      </View>
    </View>
  );
}

function ItemsCard({ items }: { items: OrderItem[] }) {
  const { t } = useTranslation();
  const { colors } = useColorScheme();
  return (
    <View className="rounded-xl border border-border bg-white p-4 dark:bg-surface">
      <Text className="mb-4 text-sm font-semibold text-foreground">{t('orders.detail.items')}</Text>
      <View className="gap-4">
        {items.map((item, idx) => (
          <View
            key={`${item.variantId}-${idx}`}
            testID="merchant-order-item"
            className="flex-row items-start gap-3"
          >
            {/* Legacy snapshot imageUrl is not an Oxy file ID. Keep its space until the media DTO is migrated. */}
            <View className="h-12 w-12 items-center justify-center rounded-lg border border-border bg-muted">
              <Package size={22} color={colors.mutedForeground} />
            </View>
            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-sm font-semibold text-foreground">{item.title}</Text>
              <Text className="text-xs text-muted-foreground">
                {t('orders.detail.itemVariantQuantity', {
                  variant: item.variantTitle,
                  quantity: item.quantity,
                })}
              </Text>
              <View className="flex-row flex-wrap items-center justify-between gap-2">
                <View className="flex-row items-center gap-1">
                  <Text className="text-xs text-muted-foreground">{t('resourceList.price')}</Text>
                  <PriceDisplay
                    price={item.unitPrice.shop}
                    primaryClassName="text-xs text-muted-foreground"
                  />
                </View>
                <PriceDisplay
                  price={item.lineTotal.shop}
                  primaryClassName="text-sm font-semibold"
                />
              </View>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

function TotalRow({
  label,
  amount,
  bold,
}: {
  label: string;
  amount: React.ReactNode;
  bold?: boolean;
}) {
  return (
    <View className="flex-row items-center justify-between">
      <Text
        className={bold ? 'text-sm font-semibold text-foreground' : 'text-sm text-muted-foreground'}
      >
        {label}
      </Text>
      {amount}
    </View>
  );
}

function TotalsCard({ order }: { order: MerchantOrder }) {
  const { t } = useTranslation();
  const { totals } = order;
  return (
    <View className="rounded-xl border border-border bg-white p-4 dark:bg-surface">
      <Text className="mb-3 text-sm font-semibold text-foreground">
        {t('orders.totals.heading')}
      </Text>
      <View className="gap-2">
        <TotalRow
          label={t('orders.totals.subtotal')}
          amount={<PriceDisplay price={totals.subtotal.shop} primaryClassName="text-sm" />}
        />
        {totals.discountTotal.shop.amount > 0 ? (
          <TotalRow
            label={t('orders.totals.discounts')}
            amount={
              <PriceDisplay
                price={totals.discountTotal.shop}
                primaryClassName="text-sm text-destructive"
              />
            }
          />
        ) : null}
        <TotalRow
          label={t('orders.totals.tax')}
          amount={<PriceDisplay price={totals.tax.shop} primaryClassName="text-sm" />}
        />
        <TotalRow
          label={t('orders.totals.shipping')}
          amount={<PriceDisplay price={totals.shipping.shop} primaryClassName="text-sm" />}
        />
        <View className="my-1 h-px bg-border" />
        <TotalRow
          label={t('orders.totals.total')}
          bold
          amount={
            <PriceDisplay price={totals.grandTotal.shop} primaryClassName="text-base font-bold" />
          }
        />
      </View>
    </View>
  );
}

/**
 * What Mercaria took from this sale and what the seller is paid (ADR 0018).
 *
 * Every figure is the order's IMMUTABLE fee snapshot (`marketplaceFee`, from
 * `GET /admin/stores/:storeId/orders/:id`), never today's schedule, so this is
 * the fee the settlement deducted. The payout is the order's total in the
 * currency it was charged in less that fee — the same subtraction
 * `deriveSellerNetShares` makes — and is shown only when the two share a
 * currency; a figure converted here would be a second FX authority.
 *
 * A FairCoin-paid order (`faircoin_exempt`, ADR 0020) says it carries no fee
 * because of the method. `not_applicable` (an order Mercaria itself sold) and an order with no
 * snapshot (POS, connector import) show nothing: no marketplace fee concept
 * applies to them.
 */
function MarketplaceFeeCard({ order }: { order: MerchantOrder }) {
  const { t } = useTranslation();
  const fee = order.marketplaceFee;
  if (!fee || fee.result === 'not_applicable') return null;
  const charged = order.totals.grandTotal.presentment;

  return (
    <View className="rounded-xl border border-border bg-white p-4 dark:bg-surface">
      <Text className="mb-3 text-sm font-semibold text-foreground">{t('orders.fee.heading')}</Text>
      {fee.result === 'calculated' && fee.fee && fee.paidWith === 'card_direct' ? (
        // A DIRECT charge on the seller's own account (ADR 0022): the amount is
        // what Peable took as its application fee, the provider bills its processing
        // fee to the seller, and Mercaria held none of the money — so there is no
        // "you receive" figure here, which only the seller's own payments show.
        <View className="gap-2">
          <TotalRow
            label={t('orders.fee.applicationFee')}
            amount={<PriceDisplay price={fee.fee} primaryClassName="text-sm" />}
          />
          <TotalRow
            label={t('orders.fee.processing')}
            amount={
              <Text className="text-sm text-foreground">{t('orders.fee.processingDirect')}</Text>
            }
          />
          <Text className="mt-1 text-xs text-muted-foreground">{t('orders.fee.directNote')}</Text>
        </View>
      ) : fee.result === 'calculated' && fee.fee ? (
        <View className="gap-2">
          <TotalRow
            label={t('orders.fee.fee')}
            amount={<PriceDisplay price={fee.fee} primaryClassName="text-sm" />}
          />
          <TotalRow
            label={t('orders.fee.processing')}
            amount={
              // A platform charge placed before ADR 0022: Mercaria paid the
              // processor and the snapshot's fee was all the seller paid.
              <Text className="text-sm text-foreground">{t('orders.fee.processingIncluded')}</Text>
            }
          />
          {fee.fee.currency === charged.currency ? (
            <>
              <View className="my-1 h-px bg-border" />
              <TotalRow
                label={t('orders.fee.net')}
                bold
                amount={
                  <PriceDisplay
                    price={{
                      amount: Math.max(0, charged.amount - fee.fee.amount),
                      currency: charged.currency,
                    }}
                    primaryClassName="text-base font-bold"
                  />
                }
              />
            </>
          ) : null}
          <Text className="mt-1 text-xs text-muted-foreground">{t('orders.fee.refundNote')}</Text>
        </View>
      ) : (
        <Text className="text-xs text-muted-foreground">
          {t(fee.result === 'faircoin_exempt' ? 'orders.fee.faircoin' : 'orders.fee.none')}
        </Text>
      )}
    </View>
  );
}

function ShippingAddressCard({ order }: { order: MerchantOrder }) {
  const { t, locale } = useTranslation();
  const a = order.shippingAddress;
  if (!a) {
    /**
     * A DIGITAL order has no address at all (#1015, ADR 0010 D8) — absent, not
     * blank. Saying so beats an empty card: a merchant looking at a download order
     * needs to know nothing is missing.
     */
    return (
      <View className="rounded-xl border border-border bg-white p-4 dark:bg-surface">
        <Text className="mb-2 text-sm font-semibold text-foreground">
          {t('orders.detail.shipTo')}
        </Text>
        <Text className="text-sm text-muted-foreground">{t('orders.detail.shipToNone')}</Text>
      </View>
    );
  }
  return (
    <View className="rounded-xl border border-border bg-white p-4 dark:bg-surface">
      <Text className="mb-2 text-sm font-semibold text-foreground">
        {t('orders.detail.shipTo')}
      </Text>
      <Text className="text-sm text-foreground">{a.recipientName}</Text>
      <Text className="text-sm text-muted-foreground">{a.line1}</Text>
      {a.line2 ? <Text className="text-sm text-muted-foreground">{a.line2}</Text> : null}
      <Text className="text-sm text-muted-foreground">
        {a.city}
        {a.region ? `, ${a.region}` : ''} {a.postalCode}
      </Text>
      {/* The country is an ISO alpha-2 CODE on the wire (#560). #513 fixed
          this exact shape on the storefront; the remedy is the same import. */}
      <Text className="text-sm text-muted-foreground">{formatRegionName(a.country, locale)}</Text>
    </View>
  );
}

function StatusHistoryCard({ order }: { order: MerchantOrder }) {
  const { t, locale } = useTranslation();
  return (
    <View className="rounded-xl border border-border bg-white p-4 dark:bg-surface">
      <Text className="mb-3 text-sm font-semibold text-foreground">
        {t('orders.detail.history')}
      </Text>
      <View className="gap-2">
        {order.statusHistory.map((event, idx) => (
          <View key={`${event.status}-${idx}`} className="gap-2 border-b border-border pb-3">
            <View className="flex-row flex-wrap items-center gap-2">
              <OrderStatusBadge status={event.status} />
              {event.note ? (
                <Text className="min-w-0 flex-1 text-xs text-muted-foreground">{event.note}</Text>
              ) : null}
            </View>
            <Text className="text-xs text-muted-foreground">
              {formatDateTime(event.at, locale)}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/**
 * Chip presentation per MONEY state: the pill's background and its label's colour.
 *
 * Keyed on `RefundProviderState` and deliberately NOT on `Refund.status`: that
 * one is the commerce lifecycle and already reads `refunded` the instant
 * Mercaria commits the record, before a cent has left the rail. Only
 * `providerState` answers what an operator on this screen is actually asking —
 * has the buyer got the money back yet.
 *
 * `labelKey` is a translation KEY rather than a sentence (#398): this map is
 * evaluated at import, before the locale store has rehydrated, so a resolved
 * label would freeze whatever language loaded first.
 */
const REFUND_STATE_CHIPS: Record<RefundProviderState, { labelKey: string; tone: AccentTone }> = {
  // Approved and moving, but NOT yet in the buyer's hands — muted, not a success tone.
  pending: { labelKey: 'orders.refundState.pending', tone: 'default' },
  succeeded: { labelKey: 'orders.refundState.succeeded', tone: 'primary' },
  failed: { labelKey: 'orders.refundState.failed', tone: 'error' },
  canceled: { labelKey: 'orders.refundState.canceled', tone: 'default' },
};

function RefundsCard({ storeId, order }: { storeId: string; order: MerchantOrder }) {
  const { t } = useTranslation();
  // No extra `can("orders:read")` gate: the whole screen already sits behind
  // `RequireStore permission="orders:read"`, which is exactly what the GET
  // endpoint enforces, so a second check here could only ever agree with it.
  const refunds = useOrderRefunds(storeId, order.id);
  const data = canRetainDetailData(refunds.error) ? refunds.data : undefined;

  // Hide only a confirmed empty history. Failed reads are never an empty result.
  if (refunds.isSuccess && data?.length === 0) {
    return null;
  }

  return (
    <View className="rounded-xl border border-border bg-white p-4 dark:bg-surface">
      <Text className="mb-3 text-sm font-semibold text-foreground">
        {t('orders.detail.refunds')}
      </Text>
      <View testID="merchant-refund-history-status" accessibilityLiveRegion="polite">
        {refunds.isError ? (
          <View className="mb-3 flex-row flex-wrap items-center justify-between gap-2">
            <Text className="text-sm text-foreground">{t('orders.detail.refundsLoadFailed')}</Text>
            <Button
              size="sm"
              appearance="outline"
              material="flat"
              disabled={refunds.isFetching}
              onPress={() => {
                void refunds.refetch();
              }}
            >
              {t('common.retry')}
            </Button>
          </View>
        ) : null}
        {refunds.isFetching ? (
          <Loading variant="inline" size="sm" accessibilityLabel={t('common.loading')} />
        ) : null}
      </View>
      <View testID="merchant-refund-history" className="gap-3">
        {data?.map((refund) => (
          <RefundRow key={refund.id} refund={refund} />
        ))}
      </View>
    </View>
  );
}

function RefundRow({ refund }: { refund: Refund }) {
  const { t, locale } = useTranslation();
  // A refund with no `provider` had no rail operation at all — cash handed back
  // at a register, or an order captured on Shopify/WooCommerce and refunded
  // there. That absence is a fact about the payment, not a gap in the record,
  // so it gets no chip rather than an "unknown" one.
  const state = refund.provider ? refund.providerState : undefined;
  const chip = state ? REFUND_STATE_CHIPS[state] : undefined;

  return (
    <View className="gap-1">
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1">
          <Text className="text-sm font-medium text-foreground" numberOfLines={1}>
            {refund.rmaNumber ?? t('orders.detail.refundFallbackLabel')}
          </Text>
          <Text className="text-xs text-muted-foreground">
            {formatDate(refund.createdAt, locale)}
          </Text>
        </View>
        <PriceDisplay price={refund.totalRefunded.shop} primaryClassName="text-sm font-semibold" />
        {chip ? (
          <Badge size="label-small" variant="subtle" color={chip.tone} content={t(chip.labelKey)} />
        ) : null}
      </View>
      {/* The rail's own code, shown verbatim apart from the underscores: it is a
          merchant-safe machine code, and inventing prose around it would put
          words in the provider's mouth about why the money did not move. */}
      {state === 'failed' && refund.providerFailureCode ? (
        <Text className="text-xs text-destructive">
          {refund.providerFailureCode.replace(/_/g, ' ')}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The fulfilment buttons. `labelKey` is a translation KEY, not a sentence
 * (#398) — module scope is evaluated before the locale store has rehydrated.
 *
 * The first three reuse the status badge's keys so a status reads the same word
 * everywhere; `cancelled` carries `common.cancel` because the button is the
 * ACTION "Cancel", not the status "Cancelled".
 */
const NEXT_STATUSES: { key: FulfillmentStatus; labelKey: string }[] = [
  { key: 'processing', labelKey: ORDER_STATUS_LABEL_KEYS.processing },
  { key: 'shipped', labelKey: ORDER_STATUS_LABEL_KEYS.shipped },
  { key: 'delivered', labelKey: ORDER_STATUS_LABEL_KEYS.delivered },
  { key: 'cancelled', labelKey: 'common.cancel' },
];

/**
 * One whole confirmation sentence per transition, rather than interpolating the
 * status word into a shared frame: a status name declines and agrees differently
 * in most of the languages this app ships, and a frame plus a noun is exactly the
 * split rule 5 of the extraction contract forbids.
 */
const TRANSITION_TOAST_KEYS: Record<FulfillmentStatus, string> = {
  processing: 'orders.detail.markedProcessing',
  shipped: 'orders.detail.markedShipped',
  delivered: 'orders.detail.markedDelivered',
  cancelled: 'orders.detail.markedCancelled',
};

function FulfillmentCard({ storeId, order }: { storeId: string; order: MerchantOrder }) {
  const { t } = useTranslation();
  const { can } = useActiveStoreContext();
  const patch = usePatchOrderStatus(storeId, order.id);
  const [tracking, setTracking] = useState(order.shipping.trackingNumber ?? '');
  const [refundOpen, setRefundOpen] = useState(false);

  const canFulfil = can('orders:fulfill');
  const canRefund = can('refunds:write');

  const transition = (status: FulfillmentStatus) => {
    patch.mutate(
      {
        status,
        ...(status === 'shipped' && tracking.trim() ? { trackingNumber: tracking.trim() } : {}),
      },
      {
        onSuccess: () => toast.success(t(TRANSITION_TOAST_KEYS[status])),
        onError: () => toast.error(t('orders.detail.updateFailed')),
      },
    );
  };

  if (!canFulfil && !canRefund) {
    return null;
  }

  return (
    <View className="rounded-xl border border-border bg-white p-4 dark:bg-surface">
      <Text className="mb-3 text-sm font-semibold text-foreground">
        {t('orders.detail.fulfilment')}
      </Text>

      {/* Shipping carrier UI is intentionally hidden (Moovo integration pending);
          only a free-text tracking number is captured on "shipped". */}
      {canFulfil ? (
        <>
          <View className="mb-3">
            <Field label={t('orders.detail.trackingLabel')}>
              <TextFieldInput
                label={t('orders.detail.trackingLabel')}
                value={tracking}
                onValueChange={setTracking}
                placeholder={t('orders.detail.trackingPlaceholder')}
              />
            </Field>
          </View>
          <View className="flex-row flex-wrap gap-2">
            {NEXT_STATUSES.map((s) => (
              <Button
                key={s.key}
                size="sm"
                appearance={s.key === 'cancelled' ? 'outline' : 'solid'}
                tone={s.key === 'cancelled' ? 'neutral' : 'accent'}
                onPress={() => transition(s.key)}
                loading={patch.isPending}
              >
                {t(s.labelKey)}
              </Button>
            ))}
          </View>
        </>
      ) : null}

      {canRefund ? (
        <Button
          tone="danger"
          style={{ marginTop: 16, alignSelf: 'flex-start' }}
          size="sm"
          onPress={() => setRefundOpen(true)}
        >
          {t('orders.detail.refund')}
        </Button>
      ) : null}

      <RefundDialog
        storeId={storeId}
        order={order}
        open={refundOpen}
        onClose={() => setRefundOpen(false)}
      />
    </View>
  );
}
