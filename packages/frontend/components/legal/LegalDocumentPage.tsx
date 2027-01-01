import { View } from 'react-native';
import Head from 'expo-router/head';
import { Link } from 'expo-router';
import { Text } from '@mercaria/ui';
import { Footer } from '@/components/shell/Footer';
import { ScreenShell } from '@/components/shell/ScreenShell';
import { useTranslation } from '@/lib/i18n';
import {
  parseLegalDocument,
  resolveLegalDocument,
  type LegalBlock,
  type LegalDocumentId,
  type LegalSpan,
} from '@/lib/legal/documents';

/** Oxy's general Terms, which every Mercaria legal page sits under. */
export const OXY_TERMS_URL = 'https://oxy.so/transparency/legal/terms/';

function Spans({ spans }: { spans: readonly LegalSpan[] }) {
  return (
    <>
      {spans.map((span, index) => (
        <Text
          // biome-ignore lint/suspicious/noArrayIndexKey: spans are a static parse of one string and never reorder
          key={index}
          className={span.bold ? 'font-bold' : undefined}
        >
          {span.value}
        </Text>
      ))}
    </>
  );
}

function Block({ block }: { block: LegalBlock }) {
  switch (block.kind) {
    case 'title':
      return (
        <Text
          className="text-[28px] font-bold leading-[34px] tracking-tight text-text"
          accessibilityRole="header"
        >
          <Spans spans={block.spans} />
        </Text>
      );
    case 'heading':
      return (
        <Text className="mt-4 text-xl font-semibold leading-7 text-text" accessibilityRole="header">
          <Spans spans={block.spans} />
        </Text>
      );
    case 'list':
      return (
        <View className="gap-2 ps-4" accessibilityRole="list">
          {block.items.map((spans, index) => (
            <Text
              // biome-ignore lint/suspicious/noArrayIndexKey: items are a static parse of one string and never reorder
              key={index}
              className="text-base leading-6 text-text"
            >
              {'• '}
              <Spans spans={spans} />
            </Text>
          ))}
        </View>
      );
    case 'paragraph':
      return (
        <Text className="text-base leading-6 text-text">
          <Spans spans={block.spans} />
        </Text>
      );
  }
}

/**
 * One public legal document: the text Oxy Legal supplied, in the reader's
 * language where one exists and in English otherwise, with a plain statement of
 * which is which and the way to Oxy's general Terms.
 *
 * Public and unauthenticated on purpose — a buyer reads the terms before signing
 * in, and a crawler must be able to.
 */
export function LegalDocumentPage({
  id,
  path,
}: {
  id: LegalDocumentId;
  /** The route, for the canonical link. */
  path: string;
}) {
  const { t, locale } = useTranslation();
  const document = resolveLegalDocument(id, locale);
  const blocks = parseLegalDocument(document.text);
  const title = blocks.find((block) => block.kind === 'title');
  const headTitle = title?.spans.map((span) => span.value).join('') ?? '';

  return (
    <ScreenShell contentClassName="pt-6">
      <Head>
        <title>{t('legal.documentTitle', { title: headTitle })}</title>
        <link rel="canonical" href={`https://mercaria.co${path}`} />
      </Head>
      <View className="mb-space-32 web:mx-auto web:w-full web:max-w-[760px] gap-space-16 px-5">
        {document.inReaderLanguage ? null : (
          <View
            className="rounded-lg border border-border bg-surface p-4"
            accessibilityRole="alert"
          >
            <Text className="text-sm text-muted-foreground">{t('legal.englishOnlyNotice')}</Text>
          </View>
        )}
        {blocks.map((block, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: blocks are a static parse of one string and never reorder
          <Block key={index} block={block} />
        ))}
        <View className="mt-6 gap-2 border-t border-border pt-4">
          <Link href={OXY_TERMS_URL} className="text-sm underline">
            <Text className="text-sm text-muted-foreground">{t('legal.oxyTermsLink')}</Text>
          </Link>
          <Link href="/ranking" className="text-sm underline">
            <Text className="text-sm text-muted-foreground">{t('ranking.howItWorksLink')}</Text>
          </Link>
        </View>
      </View>
      <Footer />
    </ScreenShell>
  );
}
