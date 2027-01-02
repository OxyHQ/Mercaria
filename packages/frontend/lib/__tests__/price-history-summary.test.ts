import { describe, expect, it } from 'vitest';
import type { PriceHistoryPoint, PriceHistoryResponse } from '@mercaria/shared-types';
import { priceHistorySentences } from '../price-history-summary';

const point = (amount: number, observedAt: string): PriceHistoryPoint =>
  ({
    bucketStart: observedAt,
    measure: 'lowest_item_price',
    segment: 'new',
    value: { money: { amount, currency: 'FAIR' } },
    offerId: 'offer',
    observationId: 'obs',
    observedAt,
    contributingObservationCount: 1,
  }) as unknown as PriceHistoryPoint;

const deps = {
  t: (key: string, options?: Record<string, unknown>) => `${key}${JSON.stringify(options ?? {})}`,
  formatMoney: (money: { amount: number }) => ['money(', String(money.amount), ')'].join(''),
  formatDate: (instant: string) => `date(${instant.slice(0, 10)})`,
};

function response(points: PriceHistoryPoint[]): PriceHistoryResponse {
  const lowest = points.reduce((a, b) => (b.value.money.amount < a.value.money.amount ? b : a));
  const range = { from: '2026-10-04T03:08:38.435Z', to: '2027-01-02T03:08:38.435Z' };
  return {
    summary: {
      sentences: ['English server sentence with 2026-10-04T03:08:38.435Z and 79.97777778 FAIR.'],
      pointCount: points.length,
      gapCount: 0,
      lowest: { ...range, value: lowest.value, observedAt: lowest.observedAt },
      latest: points[points.length - 1],
    },
  } as unknown as PriceHistoryResponse;
}

describe('priceHistorySentences', () => {
  it('states each fact through the locale registry, from structured fields', () => {
    const sentences = priceHistorySentences(
      response([
        point(8_000_000_000, '2026-10-05T00:00:00Z'),
        point(7_997_777_778, '2026-12-01T00:00:00Z'),
      ]),
      deps,
    );
    expect(sentences).toEqual([
      'product.priceHistory.observations{"count":2,"from":"date(2026-10-04)","to":"date(2027-01-02)"}',
      'product.priceHistory.lowestOn{"amount":"money(7997777778)","date":"date(2026-12-01)"}',
      'product.priceHistory.latestOn{"amount":"money(7997777778)","date":"date(2026-12-01)"}',
    ]);
  });

  it("never repeats the server's English sentence, raw instants or storage-precision amounts", () => {
    const joined = priceHistorySentences(
      response([point(7_997_777_778, '2026-12-01T00:00:00Z')]),
      deps,
    ).join(' ');
    expect(joined).not.toContain('T03:08:38');
    expect(joined).not.toContain('79.97777778');
  });

  it('says nothing was observed when there are no points', () => {
    const empty = {
      summary: { sentences: [], pointCount: 0, gapCount: 1 },
    } as unknown as PriceHistoryResponse;
    expect(priceHistorySentences(empty, deps)).toEqual(['product.priceHistory.noneObserved{}']);
  });

  it('drops a sentence whose date cannot be rendered instead of printing a placeholder', () => {
    const sentences = priceHistorySentences(response([point(100, '2026-12-01T00:00:00Z')]), {
      ...deps,
      formatDate: () => null,
    });
    expect(sentences).toEqual([]);
  });
});
