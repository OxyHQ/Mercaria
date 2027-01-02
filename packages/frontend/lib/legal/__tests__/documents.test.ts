import { describe, expect, it } from 'vitest';
import {
  LEGAL_DOCUMENTS,
  LEGAL_FALLBACK_LANGUAGE,
  parseLegalDocument,
  parseSpans,
  resolveLegalDocument,
} from '../documents';

describe('resolveLegalDocument', () => {
  it('serves the reader language when Legal supplied it, by base language', () => {
    expect(resolveLegalDocument('buyer-terms', 'es').language).toBe('es');
    expect(resolveLegalDocument('buyer-terms', 'es-MX').language).toBe('es');
    expect(resolveLegalDocument('buyer-terms', 'ca').inReaderLanguage).toBe(true);
  });

  it('falls back to English, the version that prevails, and says so', () => {
    for (const locale of ['ar', 'bn', 'de', 'fr', 'hi', 'ja', 'pt-BR', 'ru', 'zh-Hans']) {
      const resolved = resolveLegalDocument('buyer-terms', locale);
      expect(resolved.language).toBe(LEGAL_FALLBACK_LANGUAGE);
      expect(resolved.inReaderLanguage).toBe(false);
    }
  });
});

const DOCUMENT_IDS = ['buyer-terms', 'seller-terms', 'price-tracker-notice'] as const;

describe.each(DOCUMENT_IDS)('the %s translations', (id) => {
  const clauseNumbers = (text: string) =>
    parseLegalDocument(text)
      .filter((block) => block.kind === 'paragraph')
      .map((block) =>
        block.kind === 'paragraph'
          ? /^(\d+\.\d+) /.exec(block.spans[0]?.value ?? '')?.[1]
          : undefined,
      )
      .filter((n): n is string => n !== undefined);
  const count = (text: string, kind: 'heading' | 'list') =>
    parseLegalDocument(text).filter((block) => block.kind === kind).length;
  const listItems = (text: string) =>
    parseLegalDocument(text).flatMap((block) =>
      block.kind === 'list' ? [block.items.length] : [],
    );

  const { en, es, ca } = LEGAL_DOCUMENTS[id].texts;

  it('carry exactly the English clause numbering, so no clause is dropped in translation', () => {
    for (const text of [es, ca]) {
      expect(clauseNumbers(text as string)).toEqual(clauseNumbers(en as string));
      expect(count(text as string, 'heading')).toBe(count(en as string, 'heading'));
      expect(listItems(text as string)).toEqual(listItems(en as string));
    }
  });

  it('name the complaints address in every language', () => {
    for (const text of [en, es, ca]) expect(text).toContain('legal@oxy.so');
  });
});

describe('the Buyer Terms private-seller carve-out', () => {
  it('stays bold in every language', () => {
    for (const text of Object.values(LEGAL_DOCUMENTS['buyer-terms'].texts)) {
      expect(text).toMatch(/\*\*(do not apply|no se aplican|no s'apliquen)\*\*/);
    }
  });
});

describe('the Seller Terms', () => {
  it('keep the DAC7 thresholds and the 60-day rule in every language', () => {
    for (const text of Object.values(LEGAL_DOCUMENTS['seller-terms'].texts)) {
      expect(text).toContain('30');
      expect(text).toMatch(/2[.,]000 EUR|EUR 2,000/);
      expect(text).toContain('60');
    }
  });

  it('parse the trader and private-seller definitions as a two-item list', () => {
    const blocks = parseLegalDocument(LEGAL_DOCUMENTS['seller-terms'].texts.en as string);
    const first = blocks.find((block) => block.kind === 'list');
    expect(first?.kind === 'list' ? first.items.length : 0).toBe(2);
  });
});

describe('parseLegalDocument', () => {
  it('reads titles, headings, paragraphs and bold spans', () => {
    const blocks = parseLegalDocument('# T\n\n## H\n\nA **b** c\nd');
    expect(blocks.map((block) => block.kind)).toEqual(['title', 'heading', 'paragraph']);
    expect(parseSpans('A **b** c')).toEqual([
      { bold: false, value: 'A ' },
      { bold: true, value: 'b' },
      { bold: false, value: ' c' },
    ]);
  });
});

describe('the Seller Terms fee clause (8.2)', () => {
  const clause = (text: string) => text.split('\n').find((line) => line.startsWith('8.2 ')) ?? '';
  const STRIPE_SENTENCE = {
    en: 'Payment processing fees charged by Stripe are deducted from your Stripe account separately and are not included in this commission.',
    es: 'Las comisiones de procesamiento de pagos que cobra Stripe se deducen de tu cuenta de Stripe por separado y no están incluidas en esta comisión.',
    ca: 'Les comissions de processament de pagaments que cobra Stripe es dedueixen del teu compte de Stripe per separat i no estan incloses en aquesta comissió.',
  } as const;
  const SUBTOTAL = {
    en: 'item subtotal after discounts',
    es: 'subtotal de los artículos después de descuentos',
    ca: 'subtotal dels articles després de descomptes',
  } as const;

  it('states 2% of the item subtotal after discounts, with no fixed part and no per-order amount', () => {
    for (const language of ['en', 'es', 'ca'] as const) {
      const text = clause(LEGAL_DOCUMENTS['seller-terms'].texts[language] as string);
      expect(text, language).toMatch(/2 ?%/);
      expect(text, language).toContain(SUBTOTAL[language]);
      expect(text, language).not.toMatch(/5 ?%|0[.,]30|USD/);
    }
  });

  it('says the provider processing fees are deducted from the seller separately, once', () => {
    for (const language of ['en', 'es', 'ca'] as const) {
      const text = clause(LEGAL_DOCUMENTS['seller-terms'].texts[language] as string);
      expect(text, language).toContain(STRIPE_SENTENCE[language]);
      expect(text.match(/Stripe/g)?.length, language).toBe(2);
      expect(text, language).not.toMatch(
        /processing included|procesamiento de la tarjeta incluido/i,
      );
    }
  });

  it('keeps the statement that Oxy does not receive or hold the payment', () => {
    for (const language of ['en', 'es', 'ca']) {
      expect(clause(LEGAL_DOCUMENTS['seller-terms'].texts[language] as string), language).toMatch(
        /9\.2/,
      );
    }
  });
});

describe.each(['buyer-terms', 'seller-terms'] as const)('the final %s', (id) => {
  const VERSION_LINE = {
    en: '**Version 1.0. Effective 2 January 2027.**',
    es: '**Versión 1.0. En vigor desde el 2 de enero de 2027.**',
    ca: '**Versió 1.0. En vigor des del 2 de gener de 2027.**',
  } as const;

  it('is version 1.0 and carries no draft notice in any language', () => {
    expect(LEGAL_DOCUMENTS[id].version).toBe('1.0');
    for (const language of ['en', 'es', 'ca'] as const) {
      const text = LEGAL_DOCUMENTS[id].texts[language] as string;
      expect(text, language).toContain(VERSION_LINE[language]);
      expect(text, language).not.toMatch(
        /DRAFT|BORRADOR|ESBORRANY|Not published|No publicado|No publicat/,
      );
    }
  });

  it('still says the English version prevails, in every language', () => {
    const PREVAILS = {
      en: 'The English version prevails.',
      es: 'La versión en inglés prevalece.',
      ca: 'La versió en anglès preval.',
    } as const;
    for (const language of ['en', 'es', 'ca'] as const) {
      expect(LEGAL_DOCUMENTS[id].texts[language] as string, language).toContain(PREVAILS[language]);
    }
  });
});
