/**
 * The price-history sections of a product page (SEO M3): what may be claimed
 * from recorded points, and what may not.
 */

import { describe, expect, it } from 'vitest';
import {
  buildHistorySections,
  buildRelatedSection,
  firstRecordedDay,
  summarizePoints,
  type ProductHistoryGroup,
} from '../product-sections.js';

const PERIOD = { from: '2026-10-03', to: '2027-01-01' };

function group(
  segment: ProductHistoryGroup['segment'],
  points: ProductHistoryGroup['points'],
): ProductHistoryGroup {
  return { segment, points };
}

describe('no history', () => {
  it('says none has been recorded, and draws no table, no chart, no zero', () => {
    const [lead, ...rest] = buildHistorySections([], PERIOD);
    expect(lead?.id).toBe('price-history');
    expect(lead?.paragraphs?.[0]).toBe('No price history has been recorded yet.');
    expect(rest).toEqual([]);
    expect(JSON.stringify(lead)).not.toMatch(/0\.00|chart|table/u);
  });

  it('a group with no points is not drawn', () => {
    const sections = buildHistorySections([group('new', [])], PERIOD);
    expect(sections).toHaveLength(1);
  });
});

describe('one recorded point', () => {
  const points = [{ date: '2026-12-01', amount: 12_900, currency: 'EUR' as const }];

  it('is one dated point, with no extremes and no change', () => {
    expect(summarizePoints(points, PERIOD)).toEqual([
      'One price has been recorded: 129.00 EUR on 2026-12-01.',
    ]);
    const [, section] = buildHistorySections([group('new', points)], PERIOD);
    expect(section?.table?.rows).toEqual([
      ['2026-12-01', '129.00', 'EUR', 'Lowest item price (delivery not included)'],
    ]);
    expect(section?.chart).toBeUndefined();
  });
});

describe('several recorded points', () => {
  const points = [
    { date: '2026-11-01', amount: 15_000, currency: 'EUR' as const },
    { date: '2026-11-20', amount: 11_000, currency: 'EUR' as const },
    { date: '2026-12-15', amount: 13_000, currency: 'EUR' as const },
  ];

  it('computes lowest, highest and change ONLY from the recorded points, naming the period', () => {
    const [lowHigh, change] = summarizePoints(points, PERIOD);
    expect(lowHigh).toBe(
      'Between 2026-10-03 and 2027-01-01: lowest recorded 110.00 EUR on 2026-11-20, highest recorded 150.00 EUR on 2026-11-01.',
    );
    expect(change).toBe(
      'First recorded 150.00 EUR on 2026-11-01, latest 130.00 EUR on 2026-12-15 (−20.00 EUR, −13.3%).',
    );
  });

  it('draws exactly the recorded values: no point between them, no invented start', () => {
    const [, section] = buildHistorySections([group('new', points)], PERIOD);
    expect(section?.table?.rows).toHaveLength(3);
    expect(section?.chart?.values).toEqual([15_000, 11_000, 13_000]);
  });

  it('a price that did not move says unchanged', () => {
    const flat = [
      { date: '2026-11-01', amount: 100, currency: 'EUR' as const },
      { date: '2026-11-02', amount: 100, currency: 'EUR' as const },
    ];
    expect(summarizePoints(flat, PERIOD)[1]).toContain('(unchanged)');
  });
});

describe('mixed currencies', () => {
  it('states that, and computes nothing across them', () => {
    const points = [
      { date: '2026-11-01', amount: 12_000, currency: 'EUR' as const },
      { date: '2026-11-02', amount: 13_000, currency: 'USD' as const },
    ];
    const sentences = summarizePoints(points, PERIOD);
    expect(sentences).toHaveLength(1);
    expect(sentences[0]).toContain('EUR, USD');
    expect(sentences[0]).toContain('no lowest, highest or change');
    const [, section] = buildHistorySections([group('new', points)], PERIOD);
    expect(section?.chart).toBeUndefined();
    // The recorded currency of each row is preserved.
    expect(section?.table?.rows.map((row) => row[2])).toEqual(['EUR', 'USD']);
  });
});

describe('condition groups', () => {
  it('are separated and shown in a fixed order: new, refurbished, used', () => {
    const one = (currency: 'EUR') => [{ date: '2026-11-01', amount: 100, currency }];
    const sections = buildHistorySections(
      [group('used', one('EUR')), group('new', one('EUR')), group('refurbished', one('EUR'))],
      PERIOD,
    );
    expect(sections.slice(1).map((section) => section.heading)).toEqual([
      'New: recorded prices',
      'Refurbished: recorded prices',
      'Used: recorded prices',
    ]);
  });
});

describe('firstRecordedDay', () => {
  it('is the earliest recorded day across groups, or undefined', () => {
    expect(firstRecordedDay([])).toBeUndefined();
    expect(
      firstRecordedDay([
        group('new', [{ date: '2026-12-01', amount: 1, currency: 'EUR' }]),
        group('used', [{ date: '2026-11-05', amount: 1, currency: 'EUR' }]),
      ]),
    ).toBe('2026-11-05');
  });
});

describe('related products', () => {
  it('is absent with nothing to link', () => {
    expect(buildRelatedSection([])).toBeUndefined();
    expect(buildRelatedSection([{ name: 'X', path: '/p/x' }])?.links).toHaveLength(1);
  });
});
