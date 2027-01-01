import { describe, expect, it } from 'vitest';
import { buildYearSummary } from '../summary.js';
import { maskIdentifier } from '../masking.js';
import { actionAllowed, nextReminderDue } from '../collection.service.js';

const q = (
  over: Partial<{
    quarter: 1 | 2 | 3 | 4;
    currency: string;
    salesCount: number;
    considerationAmount: number;
    feesAmount: number;
  }> = {},
) => ({
  quarter: 1 as const,
  currency: 'EUR',
  salesCount: 1,
  considerationAmount: 1_000,
  feesAmount: 0,
  ...over,
});

describe('the goods-seller exemption (fewer than 30 sales AND at most EUR 2,000)', () => {
  it.each([
    {
      name: 'well under both lines',
      rows: [q({ salesCount: 5, considerationAmount: 50_000 })],
      exempt: true,
    },
    {
      name: '29 sales, exactly EUR 2,000',
      rows: [q({ salesCount: 29, considerationAmount: 200_000 })],
      exempt: true,
    },
    {
      name: '30 sales is reported',
      rows: [q({ salesCount: 30, considerationAmount: 1_000 })],
      exempt: false,
    },
    {
      name: 'one cent over EUR 2,000 is reported',
      rows: [q({ salesCount: 1, considerationAmount: 200_001 })],
      exempt: false,
    },
    {
      name: 'the lines are over the WHOLE year, not a quarter',
      rows: [
        q({ quarter: 1, salesCount: 15, considerationAmount: 100_000 }),
        q({ quarter: 2, salesCount: 15, considerationAmount: 100_001 }),
      ],
      exempt: false,
    },
  ])('$name', ({ rows, exempt }) => {
    const summary = buildYearSummary(2024, rows, true);
    expect(summary.goodsExempt).toBe(exempt);
    expect(summary.reportable).toBe(!exempt);
  });

  it('cannot decide from another currency, and reports rather than guessing', () => {
    const summary = buildYearSummary(
      2024,
      [q({ currency: 'USD', salesCount: 2, considerationAmount: 500 })],
      true,
    );
    expect(summary.goodsExempt).toBeNull();
    expect(summary.reportable).toBe(true);
  });

  it('a seller with nothing sold is not reportable, and currencies are never summed', () => {
    expect(buildYearSummary(2024, [], false).reportable).toBe(false);
    const mixed = buildYearSummary(
      2024,
      [
        q({ considerationAmount: 100 }),
        q({ currency: 'USD', considerationAmount: 300, quarter: 2 }),
      ],
      true,
    );
    expect(mixed.considerationByCurrency).toEqual({ EUR: 100, USD: 300 });
  });
});

describe('the reminder schedule and the 60-day rule', () => {
  const day = 86_400_000;
  const start = new Date(Date.UTC(2024, 5, 1));
  const at = (days: number) => new Date(start.getTime() + days * day);
  const request = (over = {}) => ({
    status: 'requested' as const,
    initialRequestAt: start,
    firstReminderAt: null,
    secondReminderAt: null,
    ...over,
  });

  it('asks for the first reminder only after 21 days, and the second 14 days after the first', () => {
    expect(nextReminderDue(request(), at(20))).toBeNull();
    expect(nextReminderDue(request(), at(21))).toBe('first');
    const first = request({ firstReminderAt: at(21) });
    expect(nextReminderDue(first, at(34))).toBeNull();
    expect(nextReminderDue(first, at(35))).toBe('second');
    expect(
      nextReminderDue(request({ firstReminderAt: at(21), secondReminderAt: at(35) }), at(200)),
    ).toBeNull();
  });

  it('allows an action only with both reminders sent and 60 days gone', () => {
    const both = request({ firstReminderAt: at(21), secondReminderAt: at(35) });
    expect(actionAllowed(both, at(59))).toBe(false);
    expect(actionAllowed(both, at(60))).toBe(true);
    expect(actionAllowed(request({ firstReminderAt: at(21) }), at(90))).toBe(false);
    expect(actionAllowed(request(), at(90))).toBe(false);
    expect(actionAllowed({ ...both, status: 'provided' as never }, at(90))).toBe(false);
  });
});

describe('masking', () => {
  it('keeps the last four characters and never the rest', () => {
    expect(maskIdentifier('ES9121000418450200051332')).toMatch(/1332$/);
    expect(maskIdentifier('ES9121000418450200051332')).not.toContain('9121');
    expect(maskIdentifier('123')).toBe('•••');
  });
});
