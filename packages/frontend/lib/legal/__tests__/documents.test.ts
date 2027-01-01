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

describe('the Buyer Terms translations', () => {
  const clauseNumbers = (text: string) =>
    parseLegalDocument(text)
      .filter((block) => block.kind === 'paragraph')
      .map((block) => /^(\d+\.\d+) /.exec(block.spans[0]?.value ?? '')?.[1])
      .filter((n): n is string => n !== undefined);
  const headings = (text: string) =>
    parseLegalDocument(text).filter((block) => block.kind === 'heading').length;

  const { en, es, ca } = LEGAL_DOCUMENTS['buyer-terms'].texts;

  it('carry exactly the English clause numbering, so no clause is dropped in translation', () => {
    expect(clauseNumbers(es as string)).toEqual(clauseNumbers(en as string));
    expect(clauseNumbers(ca as string)).toEqual(clauseNumbers(en as string));
    expect(headings(es as string)).toBe(headings(en as string));
    expect(headings(ca as string)).toBe(headings(en as string));
  });

  it('name the complaints address and keep the private-seller carve-out in every language', () => {
    for (const text of [en, es, ca]) {
      expect(text).toContain('legal@oxy.so');
      expect(text).toMatch(/\*\*(do not apply|no se aplican|no s'apliquen)\*\*/);
    }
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
