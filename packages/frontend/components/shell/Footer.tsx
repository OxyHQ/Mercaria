import { View, Pressable } from 'react-native';
import { Link } from 'expo-router';
import { Text } from '@mercaria/ui';
import { Logo } from '@/components/Logo';
import { useTranslation } from '@/lib/i18n';
import { storeRemovalHref } from '@/lib/legal-contact';

/**
 * The footer's outbound policy links.
 *
 * KEYS, not sentences: this is a module-scope `const` evaluated at import, when
 * the locale store has not rehydrated — a sentence here would freeze whichever
 * language loaded first. Resolved with `t()` at the render site below.
 *
 * ## Why these entries and not the four that used to be here
 *
 * Every entry carries the URL it opens, because a control that cannot say where
 * it goes is the defect this list was just repaired for: all four rows rendered
 * as `Pressable`s with `active:opacity-70` and NO `onPress`, so they read as
 * live to a shopper and announced themselves as buttons to a screen reader
 * while doing nothing at all.
 *
 * Privacy, Consumer Health Data Privacy and Terms survived because their
 * destinations exist and are Oxy's canonical ones, so each row opens a link Oxy
 * already publishes rather than making a new claim about where a policy lives.
 * Source code is this repository.
 *
 * Every link is a `Link`, so the web draws a real `<a href>` a crawler follows.
 * Consumer Health Data Privacy is its own link beside Privacy, never merged into
 * it: it is a separate policy (Washington My Health My Data Act, Nevada SB 370)
 * that must be reachable on its own. The same five, and the sentence above them,
 * are served before the app mounts (`public/_seo.js`).
 *
 * Mention is part of Oxy's ecosystem and is linked as a plain followed anchor:
 * no `rel`, so no `nofollow`. Its label is a name, so every locale carries it
 * unchanged. The link to Oxy itself is the maker sentence below, served and
 * drawn once, so it is not repeated here.
 *
 * About and Help were REMOVED rather than pointed somewhere. The storefront has
 * no `/about` or `/help` route, and neither has an external destination that
 * could be verified: `oxy.so/about` exists in the fleet only inside a
 * redirect-URI test fixture, and `help.oxy.so` is OXY's help centre, which is
 * not a claim anyone here can make about a marketplace shopper's questions
 * (where an order is, how a return works). Inventing either page — or aiming a
 * marketplace's "Help" at a company help site to make the row light up — would
 * keep the dead control and add a wrong promise to it. An absent row is honest;
 * a dead one is not.
 */
const FOOTER_LINKS = [
  {
    labelKey: 'shell.footer.links.privacy',
    url: 'https://oxy.so/transparency/legal/privacy/',
  },
  {
    labelKey: 'shell.footer.links.healthPrivacy',
    url: 'https://oxy.so/transparency/legal/health-privacy/',
  },
  {
    labelKey: 'shell.footer.links.terms',
    url: 'https://oxy.so/transparency/legal/terms/',
  },
  { labelKey: 'shell.footer.links.buyerTerms', url: '/terms/buyers' },
  { labelKey: 'shell.footer.links.sellerTerms', url: '/terms/sellers' },
  { labelKey: 'shell.footer.links.priceTrackerNotice', url: '/terms/price-tracker' },
  { labelKey: 'ranking.howItWorksLink', url: '/ranking' },
  {
    // "Remove my store": the way out for a store Mercaria lists from public
    // sources (the legal ruling). A `mailto:` like every other row here is a
    // `Link`, so the web draws a real `<a href>`; it is also served before the
    // app mounts (`public/_seo.js`).
    labelKey: 'shell.footer.links.removeStore',
    url: storeRemovalHref(),
  },
  {
    labelKey: 'shell.footer.links.sourceCode',
    url: 'https://github.com/OxyHQ/Mercaria',
  },
  {
    labelKey: 'shell.footer.links.mention',
    url: 'https://mention.org/',
  },
] as const;

/**
 * The catalogue's own hubs (SEO M4) — on every page, so every hub is one tap from
 * anywhere and the internal link graph has no orphan. Each is a `Link`, so the
 * web draws a real `<a href>`. Labels reuse the hubs' own titles, so there is one
 * translation of each name.
 */
const BROWSE_LINKS = [
  { labelKey: 'nav.explore', href: '/explore' },
  { labelKey: 'directory.brandsTitle', href: '/brands' },
  { labelKey: 'directory.storesTitle', href: '/stores' },
  { labelKey: 'secondHand.title', href: '/second-hand' },
  { labelKey: 'priceTracker.title', href: '/price-tracker' },
] as const;

/** A company name and its address, the same in every language. */
const MAKER = { name: 'Oxy', url: 'https://oxy.so/' } as const;

/** Stands where the maker's link goes, so the sentence keeps its own word order. */
const MAKER_SLOT = '\u0001';

/* ================================================================
   Footer — light footer for the home scroll
   ================================================================ */

export function Footer() {
  const { t } = useTranslation();
  const year = new Date().getFullYear();
  const [beforeMaker, afterMaker] = t('shell.footer.madeBy', { maker: MAKER_SLOT }).split(
    MAKER_SLOT,
  );

  return (
    <View role="contentinfo" className="mt-8 border-t border-border px-6 py-8">
      <View className="flex-row items-center gap-2">
        <Logo size={20} />
        <Text className="text-sm font-semibold text-foreground">{t('shell.footer.brand')}</Text>
      </View>

      <Text className="mt-4 text-sm text-muted-foreground">
        {beforeMaker}
        <Link href={MAKER.url} className="underline">
          {MAKER.name}
        </Link>
        {afterMaker}
      </Text>

      <View className="mt-4 flex-row flex-wrap items-center gap-4">
        {BROWSE_LINKS.map((link) => (
          <Link key={link.labelKey} href={link.href} asChild>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={t(link.labelKey)}
              className="active:opacity-70"
            >
              <Text className="text-sm font-medium text-foreground">{t(link.labelKey)}</Text>
            </Pressable>
          </Link>
        ))}
      </View>

      <View className="mt-4 flex-row flex-wrap items-center gap-4">
        {FOOTER_LINKS.map((link) => (
          <Link key={link.labelKey} href={link.url} asChild>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={t(link.labelKey)}
              className="active:opacity-70"
            >
              <Text className="text-sm text-muted-foreground">{t(link.labelKey)}</Text>
            </Pressable>
          </Link>
        ))}
      </View>

      <Text className="mt-4 text-xs text-muted-foreground">
        {t('shell.footer.copyright', { year })}
      </Text>
    </View>
  );
}
