import type { Money, PriceHistoryResponse } from '@mercaria/shared-types';

/** What the sentences need from the app: its translator and its two formatters. */
export interface PriceHistorySentenceDeps {
  readonly t: (key: string, options?: Record<string, unknown>) => string;
  readonly formatMoney: (money: Money) => string;
  /** `null` for an instant that cannot be rendered as a date. */
  readonly formatDate: (instant: string) => string | null;
}

/**
 * The plain statements a screen reader reads first (#78 API rule 7), from the
 * response's own structured facts.
 *
 * Every figure comes from a point or from the summary's extremes — never
 * recomputed here — and a date that cannot be rendered drops its sentence
 * rather than printing a placeholder. Pure, so the wording's inputs (which
 * instants, which amounts) are testable without a renderer.
 */
export function priceHistorySentences(
  response: PriceHistoryResponse,
  { t, formatMoney, formatDate }: PriceHistorySentenceDeps,
): string[] {
  const { lowest, latest, pointCount } = response.summary;
  if (pointCount === 0 || lowest === undefined) return [t('product.priceHistory.noneObserved')];

  const sentences: string[] = [];
  const from = formatDate(lowest.from);
  const to = formatDate(lowest.to);
  if (from !== null && to !== null) {
    sentences.push(t('product.priceHistory.observations', { count: pointCount, from, to }));
  }
  const lowestDate = formatDate(lowest.observedAt);
  if (lowestDate !== null) {
    sentences.push(
      t('product.priceHistory.lowestOn', {
        amount: formatMoney(lowest.value.money),
        date: lowestDate,
      }),
    );
  }
  const latestDate = latest === undefined ? null : formatDate(latest.observedAt);
  if (latest !== undefined && latestDate !== null) {
    sentences.push(
      t('product.priceHistory.latestOn', {
        amount: formatMoney(latest.value.money),
        date: latestDate,
      }),
    );
  }
  return sentences;
}
