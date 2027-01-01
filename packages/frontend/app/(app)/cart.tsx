import { CartPaymentRecovery, useCartPayment } from '@/components/payment/CartPaymentProvider';
import { renderCartVendorLink } from '@/lib/catalog/cart-vendor-links';
import { renderListingLink } from '@/lib/catalog/product-links';
import { useImageResolver } from '@oxy.so/bloom/image-resolver';
import { merchantImageSource } from '@mercaria/ui';
import { useEffect, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Image } from '@mercaria/ui';
import Head from 'expo-router/head';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useOxy } from '@oxy.so/services/ui/client';
import { RiShoppingBag3Line } from '@oxy.so/bloom/icons/RiShoppingBag3Line';
import { EmptyState } from '@oxy.so/bloom/empty-state';
import { Rating } from '@oxy.so/bloom/rating';
import {
  CartLineItem,
  CommercialDisclosure,
  SellerTypeBadge,
  PriceDisplay,
  ProductShelf,
  SectionHeader,
  Text,
  commercialSellerLabel,
  useRatingDisplay,
  type ProductSummary,
} from '@mercaria/ui';
import type { CartGroup, Money } from '@mercaria/shared-types';
import { ScreenShell } from '@/components/shell/ScreenShell';
import { REVIEW_SCOPE_HEADING_KEYS } from '@/lib/hooks/use-reviews';
import { useCart, useUpdateCartItem, useRemoveCartItem } from '@/lib/hooks/use-cart';
import { useGuestCredential } from '@/lib/stores/guest-credential-store';
import { useFeed } from '@/lib/hooks/use-feed';
import { useTranslation } from '@/lib/i18n';
import { BuyerTermsLink } from '@/components/legal/LegalLinks';

/** Vendor logo edge length (px) in the cart-group header. */
const VENDOR_LOGO_SIZE = 40;

/**
 * What an Oxy account adds to a cart that already works without one (#104).
 *
 * CONCRETE and true, which is the whole requirement: each line names something
 * the guest path genuinely does not have. "Cross-device" is deliberately worded
 * as a benefit of signing IN rather than as a description of the guest cart —
 * a guest cart lives on ONE device and the copy must never imply otherwise.
 *
 * KEYS rather than sentences: this `const` is evaluated at import, before the
 * locale store has rehydrated, so a `t()` here would freeze whichever language
 * loaded first. They are resolved at the render site instead.
 */
const ACCOUNT_BENEFIT_KEYS = [
  'cart.guestOffer.benefits.crossDevice',
  'cart.guestOffer.benefits.savedAddresses',
  'cart.guestOffer.benefits.orderHistory',
];

/** Empty state — never crashes, mirrors the home error/empty rhythm. */

/**
 * The signed-out invitation. It sits BELOW the cart and blocks nothing — the
 * point of #104 is that the guest path is complete, so this is an offer and
 * never a gate.
 *
 * It is WITHHELD when nothing in the cart can be checked out as a guest
 * (#112): "You can check out without an account" is then simply false, and
 * `GuestGroupBlockedNotice` is already saying the true thing with the same
 * sign-in button. An offer that contradicts the screen it sits under reads as
 * a bug, and this one would be reassuring somebody about a purchase they
 * cannot make.
 */
function AccountBenefitsCard() {
  const { openAccountDialog } = useOxy();
  const { t } = useTranslation();
  return (
    <View className="mb-4 rounded-3xl border border-border bg-card p-4 web:shadow">
      <Text className="text-base font-bold text-foreground">{t('cart.guestOffer.title')}</Text>
      <Text className="mt-1 text-sm text-muted-foreground">{t('cart.guestOffer.intro')}</Text>
      <View className="mt-3 gap-1.5">
        {ACCOUNT_BENEFIT_KEYS.map((benefitKey) => (
          <Text key={benefitKey} className="text-sm text-foreground">
            {`• ${t(benefitKey)}`}
          </Text>
        ))}
      </View>
      <Text className="mt-3 text-xs text-muted-foreground">{t('cart.guestOffer.footnote')}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('cart.guestOffer.signInA11yLabel')}
        onPress={() => openAccountDialog()}
        className="mt-4 items-center rounded-full border border-border py-3 web:hover:opacity-90 active:opacity-90"
      >
        <Text className="text-sm font-semibold text-foreground">{t('cart.signIn')}</Text>
      </Pressable>
    </View>
  );
}

/**
 * The recovery state for a device whose secure storage refused us (#104 guest
 * UX requirement 7).
 *
 * Honest rather than alarming: the cart works right now and will not survive a
 * restart, and the fix in the buyer's hands is to sign in. Shown only when
 * storage actually failed, so a healthy device never sees it.
 */
function GuestStorageWarning() {
  const { t } = useTranslation();
  return (
    <View className="mb-4 rounded-3xl border border-destructive/40 bg-card p-4">
      <Text accessibilityRole="alert" className="text-sm font-semibold text-foreground">
        {t('cart.storageWarning.title')}
      </Text>
      <Text className="mt-1 text-sm text-muted-foreground">{t('cart.storageWarning.body')}</Text>
    </View>
  );
}

/** One merchant's cart card: vendor header, its lines, its subtotal + checkout. */
function CartGroupCard({
  group,
  onChangeQuantity,
  onRemove,
  onCheckout,
}: {
  group: CartGroup;
  onChangeQuantity: (variantId: string, qty: number) => void;
  onRemove: (variantId: string) => void;
  onCheckout: (group: CartGroup) => void;
}) {
  const { t } = useTranslation();
  const ratingDisplay = useRatingDisplay();
  const { refusedKeys, refusalReason } = useCartPayment();
  const { vendor, commercial } = group;
  const resolveImage = useImageResolver();
  const logoSource = merchantImageSource(vendor.logoUrl, resolveImage);
  // #129 cart rules 1-3: the SELLER a buyer reads comes from the group's
  // commercial presentation, never from `vendor.name`. `vendor` names whose
  // CATALOGUE the lines came from, which is what the logo and the storefront
  // link need — and on a group Mercaria sells itself those are two different
  // parties, so rendering the vendor's name as the seller is exactly the
  // mislabelling acceptance 2 forbids.
  const sellerName = commercialSellerLabel(t, commercial);
  // A rating is a rating OF THE VENDOR. On a Mercaria-sold group it would read
  // as a rating of Mercaria, which nobody left, so it is withheld rather than
  // relabelled.
  const showRating = vendor.rating !== undefined && commercial.mode === 'connected_marketplace';
  const linksToVendor = commercial.mode === 'connected_marketplace';
  const headerContent = (
    <>
      <View
        className="overflow-hidden rounded-full bg-muted"
        style={{ width: VENDOR_LOGO_SIZE, height: VENDOR_LOGO_SIZE }}
      >
        {logoSource ? (
          <Image source={logoSource} contentFit="cover" style={StyleSheet.absoluteFill} />
        ) : null}
      </View>
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-base font-bold text-foreground">
          {sellerName}
        </Text>
        {/* A group Mercaria sells itself is not a trader or private sale; only a marketplace
            group carries the seller's declaration (DSA Art. 30; Omnibus Directive). */}
        {commercial.mode === 'connected_marketplace' ? (
          <SellerTypeBadge sellerType={vendor.sellerType} />
        ) : null}
        {showRating ? (
          // Named scope (#76 UI rule 6): this is the SELLER's service
          // rating, not a rating of what is in the basket.
          <Rating
            {...ratingDisplay({
              rating: vendor.rating ?? 0,
              reviews: vendor.reviewCount ?? 0,
              subject: t(REVIEW_SCOPE_HEADING_KEYS.merchant),
            })}
            size="sm"
            style={{ marginTop: 2 }}
          />
        ) : null}
      </View>
    </>
  );

  return (
    <View className="mb-4 overflow-hidden rounded-3xl border border-border bg-card p-4 web:shadow">
      {refusedKeys.has(group.sellerKey) ? (
        <Text accessibilityRole="alert" className="mb-2 text-sm text-destructive">
          {t(
            refusalReason === 'seller_not_activated'
              ? 'checkout.summary.notAcceptingOrders'
              : 'checkout.summary.cannotAcceptPayment',
          )}
        </Text>
      ) : null}
      {/* Header: the seller, linked to the vendor page only when they are one. */}
      {(linksToVendor
        ? renderCartVendorLink(
            vendor,
            <Pressable
              accessibilityLabel={t('cart.group.visitSellerA11yLabel', { seller: sellerName })}
              className="flex-row items-center gap-3"
            >
              {headerContent}
            </Pressable>,
          )
        : null) ?? (
        <View
          accessibilityLabel={t('cart.group.soldByA11yLabel', { seller: sellerName })}
          className="flex-row items-center gap-3"
        >
          {headerContent}
        </View>
      )}

      {/* What this group's commercial mode means, from the server's own list. */}
      <View className="mt-3">
        <CommercialDisclosure presentation={commercial} />
      </View>

      {/* Lines */}
      <View className="mt-4 gap-4">
        {group.items.map((item) => (
          <CartLineItem
            key={item.variantId}
            item={item}
            onChangeQuantity={onChangeQuantity}
            onRemove={onRemove}
          />
        ))}
      </View>

      {/* Subtotal + checkout (sibling to the vendor link, never nested) */}
      <View className="mt-5 flex-row items-center justify-between border-t border-border pt-4">
        <Text className="text-sm text-muted-foreground">{t('cart.group.subtotal')}</Text>
        <PriceDisplay price={group.subtotal} primaryClassName="text-base font-bold" />
      </View>
      {group.guestCheckout?.status === 'blocked' ? (
        <GuestGroupBlockedNotice vendorName={sellerName} />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('cart.group.checkoutWithA11yLabel', { seller: sellerName })}
          onPress={() => onCheckout(group)}
          className="mt-4 items-center rounded-full bg-primary py-3.5 web:hover:opacity-90 active:opacity-90"
        >
          <Text className="text-sm font-semibold text-primary-foreground">
            {t('cart.group.checkout')}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * What a guest sees on a group they cannot check out (#112).
 *
 * The SERVER decided this — `CartGroup.guestCheckout` carries the same verdict
 * checkout will enforce — so the items stay visible and priced and only the
 * checkout affordance changes. Hiding the group instead would make the cart
 * disagree with what the buyer added, and leaving the button would send them to
 * a refusal they could have been told about here.
 *
 * The copy says what is true and offers the one remedy that works. It does not
 * name a criterion, a policy or a seller's readiness: the server sends ONE
 * reason for the whole gate, and a client that could tell those apart would be
 * a switchboard somebody could read out one item at a time.
 */
function GuestGroupBlockedNotice({ vendorName }: { vendorName: string }) {
  const { openAccountDialog } = useOxy();
  const { t } = useTranslation();
  return (
    <View className="mt-4 rounded-2xl border border-border bg-muted p-4">
      <Text className="text-sm font-semibold text-foreground">{t('cart.guestBlocked.title')}</Text>
      <Text className="mt-1 text-sm text-muted-foreground">
        {t('cart.guestBlocked.body', { seller: vendorName })}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('cart.guestBlocked.signInA11yLabel')}
        onPress={() => openAccountDialog()}
        className="mt-4 items-center rounded-full bg-primary py-3 web:hover:opacity-90 active:opacity-90"
      >
        <Text className="text-sm font-semibold text-primary-foreground">{t('cart.signIn')}</Text>
      </Pressable>
    </View>
  );
}

/** Cart body — only the content; the host (web flow / native scroll) wraps it. */
function CartBody() {
  const { t } = useTranslation();
  const router = useRouter();
  const payment = useCartPayment();
  const { pay, seller, pickup } = useLocalSearchParams<{
    pay?: string;
    seller?: string;
    pickup?: string;
  }>();
  const openedLink = useRef(false);
  const { isAuthenticated, isLoading: accountLoading } = useOxy();
  const { data: cart, isLoading, isError } = useCart();
  const { storageAvailable } = useGuestCredential();
  const { data: feed } = useFeed();
  useEffect(() => {
    if (pay !== '1') {
      openedLink.current = false;
      return;
    }
    if (!cart || accountLoading || openedLink.current) return;
    openedLink.current = true;
    payment.begin(
      cart,
      seller
        ?.split(',')
        .map((key) => key.trim())
        .filter(Boolean),
      pickup,
    );
    if (!pickup) router.setParams({ pay: undefined, seller: undefined, pickup: undefined });
  }, [cart, accountLoading, pay, seller, pickup, payment, router]);

  const updateItem = useUpdateCartItem();
  const removeItem = useRemoveCartItem();

  const onChangeQuantity = (variantId: string, qty: number) => {
    updateItem.mutate({ variantId, input: { quantity: qty } });
  };

  const onRemove = (variantId: string) => {
    removeItem.mutate(variantId);
  };

  const onCheckout = (group: CartGroup) => {
    if (payment.resumeSubmitted()) return;
    router.setParams({ pay: undefined, seller: undefined, pickup: undefined });
    if (cart) payment.begin(cart, [group.sellerKey]);
  };
  const onCheckoutAll = () => {
    if (payment.resumeSubmitted()) return;
    router.setParams({ pay: undefined, seller: undefined, pickup: undefined });
    if (cart) payment.begin(cart);
  };

  // Bottom recommendation shelf: flatten product-feed-section products.
  const recommendations = useMemo<ProductSummary[]>(() => {
    const sections = feed?.sections ?? [];
    return sections.flatMap((section) =>
      section.kind === 'products' ? (section.products ?? []) : [],
    );
  }, [feed]);

  const groups = cart?.groups ?? [];
  const blockedGroups = groups.filter((group) => group.guestCheckout?.status === 'blocked');
  const checkoutableGroups = groups.filter((group) => group.guestCheckout?.status !== 'blocked');
  const checkoutableKeys = checkoutableGroups.map((group) => group.sellerKey);
  // Summed on the client purely for DISPLAY, and only over one currency: every
  // cart line is already converted to `cart.currency` at hydration, so this is
  // an addition rather than a conversion. Checkout reprices authoritatively.
  // `null` with no cart, rather than a defaulted currency — the presentment
  // currency is the server's answer and a fallback here would be a second one.
  const checkoutableTotal: Money | null = cart
    ? {
        amount: checkoutableGroups.reduce((total, group) => total + group.subtotal.amount, 0),
        currency: cart.currency,
      }
    : null;

  return (
    <>
      <SectionHeader level={1} title={t('cart.title')} />
      <CartPaymentRecovery />

      {/* Signing out of the cart is no longer a state this screen has: the cart
          belongs to whoever the server resolves the caller to be, so a guest
          sees their own real cart here and the auth check below decides only
          what to OFFER them, never what to withhold (#104). */}
      {isLoading && !cart ? (
        <View
          className="px-4 py-16"
          accessibilityRole="progressbar"
          accessibilityLabel={t('cart.loadingA11yLabel')}
        >
          <View className="mb-4 h-40 w-full rounded-3xl bg-muted" />
          <View className="h-40 w-full rounded-3xl bg-muted" />
        </View>
      ) : isError && !cart ? (
        <EmptyState
          icon={RiShoppingBag3Line}
          media="circle"
          title={t('cart.error.title')}
          description={t('cart.error.subtitle')}
        />
      ) : groups.length === 0 ? (
        <>
          <EmptyState
            icon={RiShoppingBag3Line}
            media="circle"
            title={t('cart.empty.title')}
            description={t('cart.empty.subtitle')}
          />
          {!isAuthenticated ? (
            <View className="px-4">
              <AccountBenefitsCard />
            </View>
          ) : null}
        </>
      ) : (
        <View className="px-4">
          {!isAuthenticated && !storageAvailable ? <GuestStorageWarning /> : null}

          {groups.map((group) => (
            <CartGroupCard
              key={`${group.vendor.kind}:${group.vendor.id}`}
              group={group}
              onChangeQuantity={onChangeQuantity}
              onRemove={onRemove}
              onCheckout={onCheckout}
            />
          ))}

          {/* Whole-cart checkout — only meaningful with more than one vendor
              (with a single group the per-vendor button already does this), and
              only when at least one group is checkout-able for this caller. */}
          {groups.length > 1 && checkoutableTotal && checkoutableKeys.length > 0 ? (
            <View className="mb-4 rounded-3xl border border-border bg-card p-4 web:shadow">
              <View className="flex-row items-center justify-between">
                <Text className="text-sm text-muted-foreground">
                  {blockedGroups.length === 0
                    ? t('cart.summary.totalAll')
                    : t('cart.summary.totalAvailable')}
                </Text>
                {/* The figure has to be the one the button will charge. Showing
                    the whole cart's subtotal beside a button that places only
                    part of it is the mismatch a buyer reads as a bug. */}
                <PriceDisplay price={checkoutableTotal} primaryClassName="text-base font-bold" />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  blockedGroups.length === 0
                    ? t('cart.summary.checkoutAllA11yLabel')
                    : t('cart.summary.checkoutAvailableA11yLabel')
                }
                onPress={onCheckoutAll}
                className="mt-4 items-center rounded-full bg-primary py-3.5 web:hover:opacity-90 active:opacity-90"
              >
                <Text className="text-sm font-semibold text-primary-foreground">
                  {blockedGroups.length === 0
                    ? t('cart.summary.checkoutAll')
                    : t('cart.summary.checkoutAvailable')}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {/* The offer sits BELOW the cart and its checkout buttons, so it can
              never read as a step between the buyer and their purchase — and
              it is withheld outright when none of them would work. */}
          {!isAuthenticated && checkoutableKeys.length > 0 ? <AccountBenefitsCard /> : null}
        </View>
      )}

      {/* Bottom recommendation shelf — rendered only when feed products exist. */}
      {recommendations.length > 0 ? (
        <View className="mt-6">
          {/* Heading of the bottom recommendation shelf. */}
          <ProductShelf
            title={t('cart.recommendations.title')}
            items={recommendations}
            renderProductLink={renderListingLink}
          />
        </View>
      ) : null}

      <View className="h-24" />
    </>
  );
}

export default function CartScreen() {
  const { t } = useTranslation();
  return (
    // The cart is a narrower column than the home/store feed
    // (`max-w-[1200px]`) and gets `pt-5` on both platforms.
    <ScreenShell contentClassName="pt-5 web:max-w-[1200px]">
      <Head>
        <title>{t('cart.pageTitle')}</title>
      </Head>
      <CartBody />
      <View className="items-center pb-6 pt-2">
        <BuyerTermsLink />
      </View>
    </ScreenShell>
  );
}
