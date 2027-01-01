import { BUYER_TERMS_CA } from './buyer-terms.ca';
import { BUYER_TERMS_EN } from './buyer-terms.en';
import { BUYER_TERMS_ES } from './buyer-terms.es';
import { PRICE_TRACKER_NOTICE_CA } from './price-tracker-notice.ca';
import { PRICE_TRACKER_NOTICE_EN } from './price-tracker-notice.en';
import { PRICE_TRACKER_NOTICE_ES } from './price-tracker-notice.es';
import { SELLER_TERMS_CA } from './seller-terms.ca';
import { SELLER_TERMS_EN } from './seller-terms.en';
import { SELLER_TERMS_ES } from './seller-terms.es';

/**
 * The legal documents Mercaria publishes, and the languages each one exists in.
 *
 * These are NOT locale-bundle strings, and that is deliberate. A contract is
 * drafted and reviewed by Oxy Legal in the languages Oxy Legal signs off on; a
 * machine-made or engineer-made translation of a legal text into a twelfth of
 * the registry is worse than the English original it claims to convey. The
 * bundles therefore carry only the page CHROME (titles, the "not available in
 * your language" notice, link labels) in all twelve locales, and the document
 * body is served in the reader's language where Legal has supplied it, else in
 * English — the version that prevails (`LEGAL_FALLBACK_LANGUAGE`).
 *
 * Adding a language is adding its text here; changing a text is a legal change
 * and bumps `version`.
 */
export type LegalDocumentId = 'buyer-terms' | 'seller-terms' | 'price-tracker-notice';

/** The language a document falls back to, and the one that prevails in a conflict. */
export const LEGAL_FALLBACK_LANGUAGE = 'en';

interface LegalDocumentSource {
  /** The version Oxy Legal labels the text with; shown nowhere but recorded here. */
  readonly version: string;
  /** Source text by language code (the registry's base language, e.g. `es`, `ca`). */
  readonly texts: Readonly<Record<string, string>>;
}

export const LEGAL_DOCUMENTS: Readonly<Record<LegalDocumentId, LegalDocumentSource>> = {
  'buyer-terms': {
    version: '0.1',
    texts: { en: BUYER_TERMS_EN, es: BUYER_TERMS_ES, ca: BUYER_TERMS_CA },
  },
  'seller-terms': {
    version: '0.2',
    texts: { en: SELLER_TERMS_EN, es: SELLER_TERMS_ES, ca: SELLER_TERMS_CA },
  },
  'price-tracker-notice': {
    version: '0.1',
    texts: {
      en: PRICE_TRACKER_NOTICE_EN,
      es: PRICE_TRACKER_NOTICE_ES,
      ca: PRICE_TRACKER_NOTICE_CA,
    },
  },
};

/** `pt-BR` -> `pt`, `es-MX` -> `es`, `zh-Hans` -> `zh`. */
function baseLanguage(locale: string): string {
  return locale.split('-')[0]?.toLowerCase() ?? LEGAL_FALLBACK_LANGUAGE;
}

export interface ResolvedLegalDocument {
  readonly text: string;
  /** The language the text is actually in. */
  readonly language: string;
  /** False when the reader's language has no text and the English one is shown. */
  readonly inReaderLanguage: boolean;
  readonly version: string;
}

export function resolveLegalDocument(id: LegalDocumentId, locale: string): ResolvedLegalDocument {
  const source = LEGAL_DOCUMENTS[id];
  const wanted = baseLanguage(locale);
  const own = source.texts[wanted];
  if (own !== undefined) {
    return { text: own, language: wanted, inReaderLanguage: true, version: source.version };
  }
  const fallback = source.texts[LEGAL_FALLBACK_LANGUAGE] as string;
  return {
    text: fallback,
    language: LEGAL_FALLBACK_LANGUAGE,
    inReaderLanguage: false,
    version: source.version,
  };
}

/* ────────────────────────────────────────────────────────────────────────── */
/* The Markdown subset the drafts use                                         */
/* ────────────────────────────────────────────────────────────────────────── */

export interface LegalSpan {
  readonly bold: boolean;
  readonly value: string;
}

export type LegalBlock =
  | { readonly kind: 'title'; readonly spans: readonly LegalSpan[] }
  | { readonly kind: 'heading'; readonly spans: readonly LegalSpan[] }
  | { readonly kind: 'paragraph'; readonly spans: readonly LegalSpan[] }
  | { readonly kind: 'list'; readonly items: readonly (readonly LegalSpan[])[] };

/** `**bold**` only; the drafts use nothing else inline. */
export function parseSpans(line: string): LegalSpan[] {
  return line
    .split('**')
    .map((value, index) => ({ bold: index % 2 === 1, value }))
    .filter((span) => span.value.length > 0);
}

/**
 * `# `, `## `, paragraphs separated by blank lines, and `- ` bullet lines — the whole
 * subset the drafts use. A paragraph may be followed, with no blank line between, by
 * its bullets (clauses 1.1 and 2.1 of the Seller Terms): that reads as a paragraph
 * block and then a list block.
 */
export function parseLegalDocument(text: string): LegalBlock[] {
  return text
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length > 0)
    .flatMap((chunk): LegalBlock[] => {
      if (chunk.startsWith('## ')) return [{ kind: 'heading', spans: parseSpans(chunk.slice(3)) }];
      if (chunk.startsWith('# ')) return [{ kind: 'title', spans: parseSpans(chunk.slice(2)) }];
      const lines = chunk.split('\n');
      const blocks: LegalBlock[] = [];
      let prose: string[] = [];
      let items: string[] = [];
      const flushProse = () => {
        if (prose.length > 0) {
          blocks.push({ kind: 'paragraph', spans: parseSpans(prose.join(' ')) });
          prose = [];
        }
      };
      const flushItems = () => {
        if (items.length > 0) {
          blocks.push({ kind: 'list', items: items.map(parseSpans) });
          items = [];
        }
      };
      for (const line of lines) {
        if (line.startsWith('- ')) {
          flushProse();
          items.push(line.slice(2));
        } else {
          flushItems();
          prose.push(line);
        }
      }
      flushProse();
      flushItems();
      return blocks;
    });
}
