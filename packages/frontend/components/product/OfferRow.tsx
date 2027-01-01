import { Pressable, View } from 'react-native';
import { Link, useRouter } from 'expo-router';
import type {
  OfferComparisonPrice,
  OfferFreshnessAssessment,
  OfferMoney,
  ProductPageOfferRow,
  ProductPageOfferSource,
  ProductPageSeller,
} from '@mercaria/shared-types';
import {
  OfferConditionBadge,
  OfferLabelBadge,
  SellerTypeBadge,
  Text,
  formatDate,
  formatDateTime,
  useFormatters,
} from '@mercaria/ui';
import config from '../../lib/config';
import { outboundAnchor } from '@/lib/outbound-link';
import { useTranslation } from '@/lib/i18n';

/**
 * One offer, as a shopper reads it (#71 §"Offer row").
 *
 * ## Only known facts, and an unknown says so
 *
 * Every figure on this row comes from a branch of a discriminated union that
 * HAS it. An unknown delivery cost has no `cost` property to read, an
 * unconvertible price has no `amount`, and neither renders as a zero or a
 * blank. "Unknown shipping must not appear as free shipping" is therefore not a
 * rule this component follows — it is a shape it cannot express.
 *
 * ## The action comes from `outbound` and never from the offer
 *
 * `row.outbound` is a three-branch union: the native branch carries the ids the
 * cart operates on, and neither external branch carries any. So an external
 * offer cannot be added to a cart from here by reading one field somebody
 * forgot to check — there is no field. #37's redirect is what will make the
 * external action real; until then it is disabled and says why, because a raw
 * link to a stored destination would assert at render time what only a click
 * can establish (#68's outbound gate exists for exactly that).
 */

export interface OfferRowProps {
  row: ProductPageOfferRow;
  /** Called for a native, purchasable offer. Never reachable for an external one. */
  onAddToCart?: (input: { listingId: string; productVariantId: string }) => void;
  addToCartPending?: boolean;
  isUpdating?: boolean;
}

export function OfferRow({
  row,
  onAddToCart,
  addToCartPending = false,
  isUpdating = false,
}: OfferRowProps) {
  const router = useRouter();
  const { t } = useTranslation();
  const { offer, ranked, seller, outbound } = row;

  return (
    <View
      className="gap-space-12 rounded-radius-28 border border-border-secondary p-space-16"
      // The whole row is one article to a screen reader, so the seller, the
      // price and the action are read together rather than as three unrelated
      // fragments in a list of twenty.
      accessibilityRole="none"
      accessible={false}
    >
      <View className="flex-row items-start justify-between gap-space-12">
        <View className="flex-1 gap-space-4">
          <SellerLine seller={seller} />
          {row.variantName ? (
            // On a PRODUCT-scoped page a row must say which configuration it
            // prices, or #71 acceptance 4 fails quietly: the shopper reads a
            // price for a variant they did not choose.
            <Text className="text-shop-caption text-text-secondary">{row.variantName}</Text>
          ) : null}
        </View>
        <PriceBlock price={ranked.cost.itemPrice} sourcePrice={offer.price} />
      </View>

      <View className="flex-row flex-wrap items-center gap-space-8">
        <OfferConditionBadge condition={offer.condition} />
        <DeliveryLine row={row} />
      </View>

      <AvailabilityLine availability={offer.availability} freshness={offer.freshness} />

      {offer.returnPolicy?.windowDays !== undefined ? (
        // #71 offer row 8: a return-policy summary ONLY when the seller supplied
        // one. Mercaria states no return policy on somebody else's behalf.
        <Text className="text-shop-caption text-text-secondary">
          {t('offer.returnWindow', { count: offer.returnPolicy.windowDays })}
        </Text>
      ) : null}

      {ranked.labels.length > 0 ? (
        <View className="gap-space-8">
          {ranked.labels.map((award) => (
            // Each award explained on its own (#74 §"Labels", #71 offer row 9):
            // one offer may carry several and none is a summary of the others.
            <OfferLabelBadge key={award.label} award={award} showExplanation />
          ))}
        </View>
      ) : null}

      {outbound.kind === 'native_checkout' ? (
        <View className="flex-row gap-space-8">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('offer.buyOnMercaria')}
            accessibilityState={{ disabled: addToCartPending || isUpdating }}
            disabled={addToCartPending || isUpdating}
            onPress={() =>
              onAddToCart?.({
                listingId: outbound.listingId,
                productVariantId: outbound.productVariantId,
              })
            }
            className="flex-1 items-center rounded-radius-max bg-bg-fill-inverse p-space-12"
          >
            <Text className="text-shop-buttonMedium text-text-inverse">
              {t('offer.buyOnMercaria')}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={t('offer.openSellerListingA11y')}
            disabled={isUpdating}
            accessibilityState={{ disabled: isUpdating }}
            onPress={() =>
              router.push({
                pathname: '/products/[id]',
                params: { id: outbound.listingId, variantId: outbound.productVariantId },
              })
            }
            className="items-center rounded-radius-max border border-border-secondary px-space-16 py-space-12"
          >
            <Text className="text-shop-buttonMedium text-text">{t('offer.viewListing')}</Text>
          </Pressable>
        </View>
      ) : outbound.kind === 'outbound' ? (
        <OutboundAction
          outbound={outbound}
          disabled={isUpdating}
          affiliate={offer.kind === 'affiliate'}
          priceUpdatedAt={
            offer.freshness.level === 'unknown' ? undefined : offer.freshness.observedAt
          }
        />
      ) : outbound.reason === 'no_destination' && row.source?.observedAt !== undefined ? (
        // A crowd-sourced shelf price has no page to send anyone to, and a
        // disabled "no link" button would read as a defect. What the shopper
        // needs instead is WHEN somebody saw it — the honest qualifier on a
        // price nobody is selling online.
        <SeenOnLine observedAt={row.source.observedAt} />
      ) : (
        <UnavailableAction row={row} />
      )}

      {row.source ? <SourceLine source={row.source} /> : null}
    </View>
  );
}

/** When the source saw this price, in the shopper's locale. */
function SeenOnLine({ observedAt }: { observedAt: string }) {
  const { t, locale } = useTranslation();
  return (
    <Text className="text-shop-caption text-text-secondary">
      {t('offer.seenOn', { date: formatDate(observedAt, locale) })}
    </Text>
  );
}

/**
 * The open-data source this row's facts came from (ADR 0014 D5).
 *
 * Its licence requires naming it wherever its data is shown. The licence LABEL
 * arrives as data — "ODbL 1.0" is a proper noun in every language — and only
 * the sentence around it is translated. Text, not a link: this surface opens
 * nothing outside Mercaria except through the outbound union.
 */
function SourceLine({ source }: { source: ProductPageOfferSource }) {
  const { t } = useTranslation();
  return (
    <Text className="text-shop-caption text-text-secondary">
      {source.licenceLabel === ''
        ? t('offer.dataSource', { name: source.name })
        : t('offer.dataSourceLicensed', { name: source.name, licence: source.licenceLabel })}
    </Text>
  );
}

/** Who is selling, with a link to their public page when they have one. */
function SellerLine({ seller }: { seller: ProductPageSeller }) {
  const router = useRouter();
  const { t } = useTranslation();

  if (seller.kind === 'merchant') {
    return (
      <View className="gap-space-2">
        {/*
          LINKED as of #252, and only the merchant NAME is the link.

          This was NAMED rather than linked for one recorded reason — the
          storefront had no `/merchants/:slug` route — and #73 shipped
          `app/(app)/merchants/[idOrSlug].tsx`, so the reason has expired. Every
          other seller kind on this row already links (`/stores/:handle`,
          `/sellers/:oxyUserId`); leaving the merchant as the one seller a
          shopper cannot navigate to would be an asymmetry with nothing behind
          it.

          The SLUG rather than the id: `merchants.slug` is `not null` and unique
          FOREVER, and a merged tombstone keeps its slug and redirects (ADR 0002
          D12), so a link taken today survives a merge tomorrow.

          The storefront line below stays TEXT. It names the channel, and a
          channel is not a merchant page — `/merchants/:idOrSlug` would resolve
          the operator, which for a marketplace offer is somebody other than the
          seller this row is about.
        */}
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={t('product.visitA11y', { name: seller.name })}
          onPress={() => router.push(`/merchants/${seller.slug}`)}
        >
          <Text className="text-shop-bodyTitleSmall text-text">{seller.name}</Text>
        </Pressable>
        {seller.storefront ? (
          <Text className="text-shop-caption text-text-secondary">
            {seller.marketplaceSeller
              ? // ADR 0002 D8: a marketplace offer names BOTH, because the
                // seller of record is who a buyer's warranty is with and the
                // channel is where the transaction happens.
                t('offer.soldByOn', { seller: seller.name, channel: seller.storefront.name })
              : seller.storefront.name}
          </Text>
        ) : null}
      </View>
    );
  }

  if (seller.kind === 'native_store') {
    return (
      <View className="gap-space-4">
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={t('product.visitA11y', { name: seller.name })}
          onPress={() => router.push(`/stores/${seller.handle}`)}
        >
          <Text className="text-shop-bodyTitleSmall text-text">{seller.name}</Text>
        </Pressable>
        {/* A store is a trader by definition (DSA Art. 30; Omnibus Directive). */}
        <SellerTypeBadge sellerType="trader" />
      </View>
    );
  }

  if (seller.kind === 'native_person') {
    return (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={t('offer.visitProfileA11y', { name: seller.displayName })}
        onPress={() => router.push(`/sellers/${encodeURIComponent(seller.oxyUserId)}`)}
      >
        <Text className="text-shop-bodyTitleSmall text-text">{seller.displayName}</Text>
      </Pressable>
    );
  }

  // An unresolvable seller names NOBODY rather than naming somebody wrong.
  return (
    <Text className="text-shop-bodyTitleSmall text-text-secondary">
      {t('offer.sellerNotIdentified')}
    </Text>
  );
}

/**
 * The price: the seller's published amount and currency first, with the
 * conversion beneath it, labeled as one.
 *
 * Both, because #71 offer row 3 asks for both: the amount the seller actually
 * published and the figure a shopper compares on. The seller's amount leads
 * (SEO M1) so the visible price, the page's JSON-LD and any feed name the same
 * number. An unconvertible price shows the source amount alone and says so —
 * never a converted figure Mercaria could not compute.
 */
function PriceBlock({
  price,
  sourcePrice,
}: {
  price: OfferComparisonPrice;
  sourcePrice?: OfferMoney;
}) {
  const { t } = useTranslation();
  const { formatMoney, formatSourceMoney } = useFormatters();
  const source = sourcePrice === undefined ? null : formatSourceMoney(sourcePrice);

  if (price.known === true) {
    // The seller's own amount and currency come FIRST (SEO M1): what the
    // seller asks is the fact, and it is what the page's structured data and
    // any feed name. The conversion into the shopper's currency is beneath it,
    // labeled as a conversion, and shown only when it is a different currency.
    const converted =
      source !== null && sourcePrice !== undefined && sourcePrice.currency !== price.amount.currency
        ? formatMoney(price.amount)
        : null;
    return (
      <View className="items-end gap-space-2">
        <Text className="text-shop-bodyTitleLarge text-text">
          {source ?? formatMoney(price.amount)}
        </Text>
        {converted !== null ? (
          <Text className="text-shop-caption text-text-secondary">
            {t('offer.convertedApprox', { amount: converted })}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <View className="items-end gap-space-2">
      {source === null ? (
        <Text className="text-shop-bodyTitleSmall text-text-secondary">
          {t('offer.priceNotAvailable')}
        </Text>
      ) : (
        <Text className="text-shop-bodyTitleSmall text-text">{source}</Text>
      )}
      <Text className="text-shop-caption text-text-secondary">
        {price.reason === 'not_convertible'
          ? t('offer.priceNotConvertible')
          : t('offer.priceNotPublished')}
      </Text>
    </View>
  );
}

/** Delivery, or the honest statement that nobody published it. */
function DeliveryLine({ row }: { row: ProductPageOfferRow }) {
  const { t } = useTranslation();
  const { formatSourceMoney } = useFormatters();
  const delivery = row.offer.delivery;

  if (delivery.known === false) {
    return (
      <Text className="text-shop-caption text-text-secondary">
        {delivery.pickup === 'available'
          ? t('offer.deliveryUnknownWithPickup')
          : t('offer.deliveryUnknown')}
      </Text>
    );
  }

  const cost = formatSourceMoney(delivery.cost);
  // Four WHOLE sentences rather than a base plus a suffix: a delivery window is
  // a clause, and the order a clause takes relative to the cost is a fact about
  // the language rather than about the offer.
  const free = delivery.cost.amount === 0;
  const hasWindow = delivery.minDays !== undefined && delivery.maxDays !== undefined;
  const values = {
    cost: cost ?? delivery.cost.currency,
    min: delivery.minDays,
    max: delivery.maxDays,
  };

  return (
    <Text className="text-shop-caption text-text-secondary">
      {hasWindow
        ? t(free ? 'offer.freeDeliveryWithWindow' : 'offer.deliveryCostWithWindow', values)
        : t(free ? 'offer.freeDelivery' : 'offer.deliveryCost', values)}
    </Text>
  );
}

/**
 * Availability and how recently Mercaria checked (#71 offer row 6).
 *
 * `unknown` availability is stated as unknown. Most feeds publish none, and
 * reading silence as "in stock" is what sends a buyer to a page that cannot
 * sell them anything.
 */
function AvailabilityLine({
  availability,
  freshness,
}: {
  availability: string;
  freshness: OfferFreshnessAssessment;
}) {
  const { t, locale } = useTranslation();
  const checked = formatDate(freshness.lastSeenAt, locale);
  const stale = freshness.level === 'warning';
  const availabilityText = t(AVAILABILITY_TEXT_KEYS[availability] ?? AVAILABILITY_UNKNOWN_KEY);

  // Both "checked" sentences NAME the date. With no renderable one the
  // availability term stands alone — it is already a complete translated
  // phrase — rather than interpolating a null, which i18n-js renders as the
  // literal `[missing "%{date}" value]`.
  const values = { availability: availabilityText, date: checked };

  return (
    <Text className="text-shop-caption text-text-secondary">
      {checked === null
        ? availabilityText
        : stale
          ? t('offer.availabilityCheckedStale', values)
          : t('offer.availabilityChecked', values)}
    </Text>
  );
}

/**
 * The availability vocabulary, as KEYS.
 *
 * A `switch` returning English would be evaluated per render and would still be
 * English; a map of KEYS is resolved at the render site against the locale in
 * force. An availability the server publishes and this map does not name falls
 * to the "not published" key, which is the same answer the `default` gave.
 */
const AVAILABILITY_TEXT_KEYS: Readonly<Record<string, string | undefined>> = {
  in_stock: 'offer.availability.inStock',
  out_of_stock: 'offer.availability.outOfStock',
  preorder: 'offer.availability.preorder',
  unavailable: 'offer.availability.unavailable',
};
Object.freeze(AVAILABILITY_TEXT_KEYS);

const AVAILABILITY_UNKNOWN_KEY = 'offer.availability.notPublished';

/**
 * "Go to <merchant>" — the handoff to #67's redirect.
 *
 * The button opens a MERCARIA path (`/out/<token>`) on the API host and never a
 * merchant URL: the server revalidates the offer, re-checks the source's rights,
 * admits the destination host and records the click, all at the moment of the
 * press. That is why the client is handed a path rather than a link — a URL
 * rendered into this page an hour ago cannot re-check anything.
 *
 * The HOST beside it is the merchant the server disclosed, so a shopper reads
 * where they are going before they press. It is deliberately the retailer and
 * not the affiliate network the redirect may route through.
 *
 * ## The paid-link disclosure is on the ANCHOR, and beside it in words
 *
 * `outbound.rel` (`sponsored nofollow noopener`) is applied to a REAL anchor:
 * `Link` draws an `<a href target="_blank" rel="sponsored nofollow noopener">` on
 * the web, so a crawler and a screen reader both see a paid, untrusted, new-tab
 * link before the press — and on native the same `Link` opens the URL, exactly
 * as `Linking.openURL` did. It used to be carried as data and NOT applied
 * (a `Pressable` is a `div` with no `rel`), so the page's paid links were
 * indistinguishable from editorial ones to everything but the redirect's own
 * `X-Robots-Tag`. The sentence under the button ("Mercaria may earn a
 * commission") is the disclosure a person reads.
 */
function OutboundAction({
  outbound,
  disabled,
  affiliate,
  priceUpdatedAt,
}: {
  outbound: Extract<ProductPageOfferRow['outbound'], { kind: 'outbound' }>;
  disabled: boolean;
  /** The offer's routing earns Oxy a commission: say so on the control itself. */
  affiliate: boolean;
  /** When the source last observed this price, when the offer has a bounded source. */
  priceUpdatedAt: string | undefined;
}) {
  const { t, locale } = useTranslation();
  const anchor = outboundAnchor(outbound, config.apiUrl);
  const updated = priceUpdatedAt === undefined ? null : formatDateTime(priceUpdatedAt, locale);

  return (
    <View className="gap-space-4">
      {affiliate ? (
        // A paid link is disclosed ON the control, not only on a policy page
        // (DSA Art. 26; the Price Tracker Notice, section 4.2). The destination
        // is named below, before anyone leaves Mercaria.
        <Text className="text-shop-caption font-semibold text-text-secondary">
          {t('offer.affiliateLabel')}
        </Text>
      ) : null}
      <Link href={anchor.href} target={anchor.target} rel={anchor.rel} asChild>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={
            affiliate
              ? `${t('offer.affiliateLabel')}. ${t('offer.goToHost', { host: outbound.destinationHost })}`
              : t('offer.goToHost', { host: outbound.destinationHost })
          }
          disabled={disabled}
          accessibilityState={{ disabled }}
          className="items-center rounded-radius-max border border-border-secondary p-space-12"
        >
          <Text className="text-shop-buttonMedium text-text">
            {t('offer.goToHost', { host: outbound.destinationHost })}
          </Text>
        </Pressable>
      </Link>
      <Text className="text-shop-caption text-text-secondary">
        {t('offer.continueOnHost', { host: outbound.destinationHost })}
      </Text>
      {updated === null ? null : (
        <Text className="text-shop-caption text-text-secondary">
          {t('offer.priceUpdated', { date: updated })}
        </Text>
      )}
    </View>
  );
}

/**
 * What an unpurchasable row offers instead of an action.
 *
 * The destination HOST is disclosed — #67 rule 5's "preserve the real
 * destination merchant for user disclosure before the click" — and it is
 * deliberately not a link: a hostname cannot be followed by accident and
 * carries no tracking parameters, because it is not a URL.
 */
function UnavailableAction({ row }: { row: ProductPageOfferRow }) {
  const { t } = useTranslation();
  const { outbound, offer } = row;
  if (outbound.kind !== 'unavailable') return null;

  if (outbound.reason === 'native_not_purchasable') {
    return (
      <Text className="text-shop-caption text-text-secondary" accessibilityRole="text">
        {t(nativeBlockTextKey(offer.checkout.eligible === true ? [] : offer.checkout.reasons))}
      </Text>
    );
  }

  return (
    <View className="gap-space-4">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          outbound.destinationHost === undefined
            ? t('offer.cannotOpenYetA11y')
            : t('offer.openingNotAvailableA11y', { host: outbound.destinationHost })
        }
        accessibilityState={{ disabled: true }}
        disabled
        className="items-center rounded-radius-max border border-border-secondary p-space-12 opacity-60"
      >
        <Text className="text-shop-buttonMedium text-text-secondary">
          {outbound.destinationHost === undefined
            ? t('offer.noLinkPublished')
            : t('offer.goToHost', { host: outbound.destinationHost })}
        </Text>
      </Pressable>
      <Text className="text-shop-caption text-text-secondary">
        {outbound.reason === 'no_destination'
          ? t('offer.noDestination')
          : t('offer.outboundNotAvailable')}
      </Text>
    </View>
  );
}

/**
 * Why a native offer cannot be bought, in the buyer's terms.
 *
 * A KEY rather than a sentence: this is a plain function rather than a
 * component, so it has no `t` of its own, and threading one through would put
 * the locale in a parameter list. The render site resolves it.
 */
function nativeBlockTextKey(reasons: readonly string[]): string {
  if (reasons.includes('out_of_stock')) return 'offer.blocked.outOfStock';
  if (reasons.includes('seller_not_payment_ready')) return 'offer.blocked.notPaymentReady';
  return 'offer.blocked.notAvailable';
}
