import type { AbuseReportedType, SubmitDsaNoticeInput } from '@mercaria/shared-types';

/**
 * The pure half of the notice form (DSA Art. 16): what a valid notice is, what
 * URL it starts with, and how a reference is recognised. No React, so the rules
 * are testable as a table.
 */

export type NoticeReasonKind = SubmitDsaNoticeInput['reasonKind'];

export interface NoticeFormState {
  reasonKind: NoticeReasonKind;
  explanation: string;
  exactUrl: string;
  reporterName: string;
  reporterEmail: string;
  /** "This is child sexual abuse material": name and email become optional. */
  csam: boolean;
  goodFaith: boolean;
}

/** Why a notice cannot be sent yet. Each is a key the form turns into words. */
export type NoticeFieldError =
  'explanation' | 'exactUrl' | 'reporterName' | 'reporterEmail' | 'goodFaith';

/** The server's bounds (`submitDsaNoticeSchema`), so a counter cannot promise more than it takes. */
export const NOTICE_EXPLANATION_MAX = 5_000;

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Everything wrong with the form, in the order the fields appear. Empty means it may be sent.
 *
 * Name and email are required EXCEPT for a child-abuse report (Art. 16(2)(c)); an
 * email that IS given is still checked for shape, because a typo there is a notifier
 * who can never be answered.
 */
export function validateNotice(form: NoticeFormState): NoticeFieldError[] {
  const errors: NoticeFieldError[] = [];
  if (form.explanation.trim().length === 0 || form.explanation.length > NOTICE_EXPLANATION_MAX) {
    errors.push('explanation');
  }
  if (!isHttpUrl(form.exactUrl)) errors.push('exactUrl');
  if (!form.csam && form.reporterName.trim().length === 0) errors.push('reporterName');
  const email = form.reporterEmail.trim();
  if (email.length > 0 ? !EMAIL_SHAPE.test(email) : !form.csam) errors.push('reporterEmail');
  if (!form.goodFaith) errors.push('goodFaith');
  return errors;
}

/** The request body, or `null` while the form is invalid. */
export function buildNoticeInput(
  form: NoticeFormState,
  subject: { type: AbuseReportedType; id: string },
): SubmitDsaNoticeInput | null {
  if (validateNotice(form).length > 0) return null;
  const name = form.reporterName.trim();
  const email = form.reporterEmail.trim();
  return {
    subjectType: subject.type,
    subjectId: subject.id,
    exactUrl: form.exactUrl.trim(),
    reasonKind: form.reasonKind,
    explanation: form.explanation.trim(),
    ...(name ? { reporterName: name } : {}),
    ...(email ? { reporterEmail: email } : {}),
    ...(form.csam ? { csam: true } : {}),
    goodFaithDeclared: true,
  };
}

/** Where the page the notifier is looking at lives, as a public https URL. */
const PUBLIC_ORIGIN = 'https://mercaria.co';

/**
 * The URL a notice starts with: the page being viewed on web, else the public page
 * of the reported object. The reporter can always edit it, and it is required.
 * A store or review has no URL Mercaria can derive from its id alone (stores are
 * addressed by handle), so off web they start from the home page and ask.
 */
export function defaultNoticeUrl(
  subject: { type: AbuseReportedType; id: string },
  currentUrl?: string,
): string {
  if (currentUrl && isHttpUrl(currentUrl)) return currentUrl;
  const id = encodeURIComponent(subject.id);
  if (subject.type === 'listing') return `${PUBLIC_ORIGIN}/products/${id}`;
  if (subject.type === 'seller') return `${PUBLIC_ORIGIN}/sellers/${id}`;
  return PUBLIC_ORIGIN;
}

export function emptyNoticeForm(
  subject: { type: AbuseReportedType; id: string },
  currentUrl?: string,
): NoticeFormState {
  return {
    reasonKind: 'illegal',
    explanation: '',
    exactUrl: defaultNoticeUrl(subject, currentUrl),
    reporterName: '',
    reporterEmail: '',
    csam: false,
    goodFaith: false,
  };
}

/** `NA-` and twelve characters of the reference alphabet (`services/dsa-notices/references.ts`). */
const NOTICE_REFERENCE = /^NA-[0-9A-HJKMNP-TV-Z]{12}$/;
const STATEMENT_REFERENCE = /^SR-[0-9A-HJKMNP-TV-Z]{12}$/;

export function isNoticeReference(value: string): boolean {
  return NOTICE_REFERENCE.test(value);
}

export function isStatementReference(value: string): boolean {
  return STATEMENT_REFERENCE.test(value);
}

/**
 * The route a reference is followed at, in the OBJECT form `validate:route-targets`
 * requires for a dynamic segment.
 */
export function noticeStatusTarget(reference: string) {
  return { pathname: '/notices/[reference]', params: { reference } } as const;
}

/** The text a notifier copies: the reference itself, nothing around it. */
export function referenceToCopy(reference: string): string {
  return reference.trim();
}

/** The six-month complaint window (Art. 20(1)), as the server counts it. */
export const COMPLAINT_WINDOW_MONTHS = 6;

/** What a failed complaint or notice means to a person, from the HTTP status alone. */
export type NoticeFailure = 'forbidden' | 'windowClosed' | 'notFound' | 'invalid' | 'generic';

export function noticeFailureFromStatus(status: number | undefined): NoticeFailure {
  if (status === 403) return 'forbidden';
  if (status === 409) return 'windowClosed';
  if (status === 404) return 'notFound';
  if (status === 400) return 'invalid';
  return 'generic';
}
