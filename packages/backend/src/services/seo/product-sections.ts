/**
 * The body sections of a canonical product page that are not offers (SEO M3):
 * the recorded price history and the related products.
 *
 * Pure. Everything arrives as arguments, so the rules a price history must hold
 * are testable without a database:
 *
 *  - **Only recorded observations.** Nothing is interpolated across a gap,
 *    backfilled from an estimate, or started from an invented price, and a
 *    `compareAtPrice` is never history — the input type carries none.
 *  - **The extremes are computed from the points shown**, over a period the
 *    text names, and only when every point is in ONE currency. A series that
 *    mixes currencies states that it does and computes nothing across them.
 *  - **One point is one dated point; none says none.** "No price history has
 *    been recorded yet" is the truthful sentence for an empty series, never a
 *    flat line or a zero.
 *  - **The recorded currency is kept.** Every row shows the amount and the
 *    currency the seller published it in.
 */

import type {
  ConditionGroup,
  CurrencyCode,
  SeoBodyLink,
  SeoBodySection,
} from '@mercaria/shared-types';
import { formatSchemaPrice } from './structured-data.js';

/** One recorded point: the lowest item price on one day. */
export interface ProductHistoryPoint {
  /** `YYYY-MM-DD`, UTC. */
  readonly date: string;
  /** Integer minor units in `currency`. */
  readonly amount: number;
  readonly currency: CurrencyCode;
}

/** The points of one condition group, oldest first. */
export interface ProductHistoryGroup {
  readonly segment: ConditionGroup;
  readonly points: readonly ProductHistoryPoint[];
}

/** The window the points were read over, `YYYY-MM-DD`. */
export interface ProductHistoryPeriod {
  readonly from: string;
  readonly to: string;
}

const SEGMENT_LABELS: Readonly<Record<ConditionGroup, string>> = {
  new: 'New',
  open_box: 'Open box',
  refurbished: 'Refurbished',
  used: 'Used',
  for_parts: 'For parts',
};

/** The display order: what most shoppers compare first. */
const SEGMENT_ORDER: readonly ConditionGroup[] = [
  'new',
  'open_box',
  'refurbished',
  'used',
  'for_parts',
];

/** What the measure means, stated beside the table. */
const MEASURE_LABEL = 'Lowest item price (delivery not included)';

function amountText(amount: number, currency: CurrencyCode): string {
  return `${formatSchemaPrice(amount, currency)} ${currency}`;
}

/** The first recorded day across every group, or `undefined` when none exists. */
export function firstRecordedDay(groups: readonly ProductHistoryGroup[]): string | undefined {
  // `YYYY-MM-DD` compares chronologically as a string, so the earliest is a
  // minimum, not a sort.
  let earliest: string | undefined;
  for (const group of groups) {
    for (const point of group.points) {
      if (earliest === undefined || point.date < earliest) earliest = point.date;
    }
  }
  return earliest;
}

/** The sentences that summarise one group, from its recorded points only. */
export function summarizePoints(
  points: readonly ProductHistoryPoint[],
  period: ProductHistoryPeriod,
): string[] {
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) return [];
  if (points.length === 1) {
    return [
      `One price has been recorded: ${amountText(first.amount, first.currency)} on ${first.date}.`,
    ];
  }

  const currencies = new Set(points.map((point) => point.currency));
  if (currencies.size > 1) {
    return [
      `Prices were recorded in ${[...currencies].join(', ')} between ${first.date} and ${last.date}, ` +
        'so no lowest, highest or change is stated across them.',
    ];
  }

  const currency = first.currency;
  let lowest = first;
  let highest = first;
  for (const point of points) {
    if (point.amount < lowest.amount) lowest = point;
    if (point.amount > highest.amount) highest = point;
  }
  const delta = last.amount - first.amount;
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  const percent =
    first.amount === 0 ? '' : `, ${sign}${Math.abs((delta / first.amount) * 100).toFixed(1)}%`;
  const change =
    delta === 0
      ? 'unchanged'
      : `${sign}${formatSchemaPrice(Math.abs(delta), currency)} ${currency}${percent}`;

  return [
    `Between ${period.from} and ${period.to}: lowest recorded ${amountText(lowest.amount, currency)} on ${lowest.date}, ` +
      `highest recorded ${amountText(highest.amount, currency)} on ${highest.date}.`,
    `First recorded ${amountText(first.amount, currency)} on ${first.date}, latest ${amountText(last.amount, currency)} on ${last.date} (${change}).`,
  ];
}

/**
 * The price-history sections: one lead section anchored at `#price-history`,
 * then one per condition group that has recorded points.
 */
export function buildHistorySections(
  groups: readonly ProductHistoryGroup[],
  period: ProductHistoryPeriod,
): SeoBodySection[] {
  const withPoints = SEGMENT_ORDER.flatMap((segment) => {
    const group = groups.find((candidate) => candidate.segment === segment);
    return group !== undefined && group.points.length > 0 ? [group] : [];
  });

  const lead: SeoBodySection = {
    id: 'price-history',
    heading: 'Price history',
    paragraphs:
      withPoints.length === 0
        ? [
            'No price history has been recorded yet.',
            'Mercaria records the price a seller publishes each time it is observed; days with no observation are left blank rather than estimated.',
          ]
        : [
            `Recorded between ${period.from} and ${period.to}: the lowest item price among current offers on each day, ` +
              'in the currency the seller published it. Days with no observation are gaps, not estimates.',
          ],
  };

  const sections = withPoints.map<SeoBodySection>((group) => {
    const currencies = new Set(group.points.map((point) => point.currency));
    const [only] = [...currencies];
    return {
      heading: `${SEGMENT_LABELS[group.segment]}: recorded prices`,
      paragraphs: summarizePoints(group.points, period),
      table: {
        caption: `${SEGMENT_LABELS[group.segment]} price history`,
        headers: ['Date', 'Observed price', 'Currency', 'Measure'],
        rows: group.points.map((point) => [
          point.date,
          formatSchemaPrice(point.amount, point.currency),
          point.currency,
          MEASURE_LABEL,
        ]),
      },
      ...(currencies.size === 1 && group.points.length >= 2
        ? {
            chart: {
              title: `${SEGMENT_LABELS[group.segment]} price history`,
              description: `Recorded lowest item prices in ${only}, from ${group.points[0]?.date} to ${group.points[group.points.length - 1]?.date}.`,
              values: group.points.map((point) => point.amount),
            },
          }
        : {}),
    };
  });

  return [lead, ...sections];
}

/** The "related products" block, or `undefined` when there is nothing to link. */
export function buildRelatedSection(related: readonly SeoBodyLink[]): SeoBodySection | undefined {
  if (related.length === 0) return undefined;
  return { id: 'related-products', heading: 'Related products', links: related };
}
