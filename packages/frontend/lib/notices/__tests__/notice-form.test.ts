import { describe, expect, it } from 'vitest';
import { DSA_DECISIONS, DSA_STATEMENT_GROUNDS } from '@mercaria/shared-types';
import en from '../../i18n/locales/en.json';
import {
  buildNoticeInput,
  defaultNoticeUrl,
  emptyNoticeForm,
  isNoticeReference,
  isStatementReference,
  noticeFailureFromStatus,
  noticeStatusTarget,
  referenceToCopy,
  validateNotice,
  type NoticeFormState,
} from '../notice-form';

const subject = { type: 'listing', id: 'abc123' } as const;

const filled = (overrides: Partial<NoticeFormState> = {}): NoticeFormState => ({
  ...emptyNoticeForm(subject),
  explanation: 'It has no CE marking.',
  reporterName: 'Ada',
  reporterEmail: 'ada@example.test',
  goodFaith: true,
  ...overrides,
});

describe('validateNotice', () => {
  it('accepts a complete notice', () => {
    expect(validateNotice(filled())).toEqual([]);
  });

  it('asks for everything on an empty form, in field order', () => {
    expect(validateNotice(emptyNoticeForm(subject))).toEqual([
      'explanation',
      'reporterName',
      'reporterEmail',
      'goodFaith',
    ]);
  });

  it('requires name and email unless it is a child-abuse report', () => {
    const anonymous = filled({ reporterName: '', reporterEmail: '' });
    expect(validateNotice(anonymous)).toEqual(['reporterName', 'reporterEmail']);
    expect(validateNotice({ ...anonymous, csam: true })).toEqual([]);
  });

  it('still checks an email that was given, even for a child-abuse report', () => {
    expect(validateNotice(filled({ csam: true, reporterEmail: 'not-an-email' }))).toEqual([
      'reporterEmail',
    ]);
  });

  it('will not send without the good-faith declaration, a URL, or an explanation', () => {
    expect(validateNotice(filled({ goodFaith: false }))).toEqual(['goodFaith']);
    expect(validateNotice(filled({ exactUrl: 'javascript:alert(1)' }))).toEqual(['exactUrl']);
    expect(validateNotice(filled({ exactUrl: '' }))).toEqual(['exactUrl']);
    expect(validateNotice(filled({ explanation: '   ' }))).toEqual(['explanation']);
    expect(validateNotice(filled({ explanation: 'x'.repeat(5_001) }))).toEqual(['explanation']);
  });
});

describe('buildNoticeInput', () => {
  it('is null while invalid', () => {
    expect(buildNoticeInput(filled({ goodFaith: false }), subject)).toBeNull();
  });

  it('trims, declares good faith, and omits identity a child-abuse report left out', () => {
    expect(buildNoticeInput(filled({ reporterName: ' Ada ' }), subject)).toMatchObject({
      subjectType: 'listing',
      subjectId: 'abc123',
      reasonKind: 'illegal',
      reporterName: 'Ada',
      reporterEmail: 'ada@example.test',
      goodFaithDeclared: true,
    });
    const anonymous = buildNoticeInput(
      filled({ csam: true, reporterName: '', reporterEmail: '' }),
      subject,
    );
    expect(anonymous).not.toHaveProperty('reporterName');
    expect(anonymous).not.toHaveProperty('reporterEmail');
    expect(anonymous?.csam).toBe(true);
  });
});

describe('defaultNoticeUrl', () => {
  it('takes the page being read when there is one', () => {
    expect(defaultNoticeUrl(subject, 'https://mercaria.co/products/abc123?x=1')).toBe(
      'https://mercaria.co/products/abc123?x=1',
    );
  });

  it('ignores a current URL that is not http(s), and derives one from the subject', () => {
    expect(defaultNoticeUrl(subject, 'file:///tmp/x')).toBe('https://mercaria.co/products/abc123');
    expect(defaultNoticeUrl({ type: 'seller', id: 'u 1' })).toBe(
      'https://mercaria.co/sellers/u%201',
    );
  });

  it('starts from the home page for a subject with no address of its own', () => {
    expect(defaultNoticeUrl({ type: 'store', id: 's1' })).toBe('https://mercaria.co');
    expect(defaultNoticeUrl({ type: 'review', id: 'r1' })).toBe('https://mercaria.co');
  });
});

describe('references', () => {
  it('recognises only the shape the server mints', () => {
    expect(isNoticeReference('NA-0123456789AB')).toBe(true);
    expect(isNoticeReference('NA-0123456789A')).toBe(false);
    expect(isNoticeReference('NA-0123456789AI')).toBe(false);
    expect(isNoticeReference('SR-0123456789AB')).toBe(false);
    expect(isStatementReference('SR-0123456789AB')).toBe(true);
  });

  it('copies exactly the reference, and links to it in the object route form', () => {
    expect(referenceToCopy('  NA-0123456789AB\n')).toBe('NA-0123456789AB');
    expect(noticeStatusTarget('NA-0123456789AB')).toEqual({
      pathname: '/notices/[reference]',
      params: { reference: 'NA-0123456789AB' },
    });
  });
});

describe('noticeFailureFromStatus', () => {
  it('names each refusal a complaint can meet', () => {
    expect(noticeFailureFromStatus(403)).toBe('forbidden');
    expect(noticeFailureFromStatus(409)).toBe('windowClosed');
    expect(noticeFailureFromStatus(404)).toBe('notFound');
    expect(noticeFailureFromStatus(400)).toBe('invalid');
    expect(noticeFailureFromStatus(500)).toBe('generic');
    expect(noticeFailureFromStatus(undefined)).toBe('generic');
  });
});

describe('the statement copy', () => {
  const lookup = (key: string): unknown =>
    key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], en);

  it('has words for every decision and ground the server can give', () => {
    const decisions: Record<string, string> = {
      removed: 'notices.statement.decision.removed',
      restricted: 'notices.statement.decision.restricted',
      changes_requested: 'notices.statement.decision.changesRequested',
      no_action: 'notices.statement.decision.noAction',
    };
    for (const decision of DSA_DECISIONS)
      expect(typeof lookup(decisions[decision] ?? '')).toBe('string');
    const grounds: Record<string, string> = {
      illegal_content: 'notices.statement.ground.illegalContent',
      terms_and_conditions: 'notices.statement.ground.terms',
    };
    for (const ground of DSA_STATEMENT_GROUNDS)
      expect(typeof lookup(grounds[ground] ?? '')).toBe('string');
  });
});
