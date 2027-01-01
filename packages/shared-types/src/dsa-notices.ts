/**
 * Notice and action, statements of reasons and complaints (DSA Articles 16, 17
 * and 20; Platform-to-Business Regulation Article 4).
 *
 * Three records, one life:
 *
 *  - a NOTICE — anybody, signed in or not, tells Mercaria a listing, seller or
 *    review is illegal or against the rules. Mercaria answers with a receipt (a
 *    reference) at once, and later with the decision;
 *  - a STATEMENT OF REASONS — what Mercaria decided, why, on what ground, whether
 *    automated means were used, and how to challenge it. The seller gets one for
 *    every restriction (Art. 17) and the notifier is told the outcome (Art. 16(5));
 *  - a COMPLAINT — the seller or the notifier challenges a decision (Art. 20). It is
 *    logged whether it arrives through the web form or by email to legal@oxy.so.
 *
 * `abuse_reports` (the authenticated CrowdSource path) is a separate thing and
 * stays one: this flow needs no account, so it cannot share a "one report per
 * reporter" key.
 */

import type { AbuseReportedType } from './moderation';

/** What the notifier says is wrong: the content is illegal, or it breaks Mercaria's rules. */
export const DSA_NOTICE_REASON_KINDS = ['illegal', 'rules'] as const;
export type DsaNoticeReasonKind = (typeof DSA_NOTICE_REASON_KINDS)[number];

/** A notice's place in its own life. */
export const DSA_NOTICE_STATUSES = ['received', 'under_review', 'decided'] as const;
export type DsaNoticeStatus = (typeof DSA_NOTICE_STATUSES)[number];

/** What Mercaria decided to do. `no_action` is a decision too, and the notifier is told. */
export const DSA_DECISIONS = ['removed', 'restricted', 'changes_requested', 'no_action'] as const;
export type DsaDecision = (typeof DSA_DECISIONS)[number];

/** The ground a decision rests on (Art. 17(3)(d), (e)). */
export const DSA_STATEMENT_GROUNDS = ['illegal_content', 'terms_and_conditions'] as const;
export type DsaStatementGround = (typeof DSA_STATEMENT_GROUNDS)[number];

/** Who a statement of reasons is addressed to. */
export const DSA_STATEMENT_RECIPIENT_KINDS = ['seller', 'notifier'] as const;
export type DsaStatementRecipientKind = (typeof DSA_STATEMENT_RECIPIENT_KINDS)[number];

export const DSA_COMPLAINT_CHANNELS = ['web', 'email'] as const;
export type DsaComplaintChannel = (typeof DSA_COMPLAINT_CHANNELS)[number];

export const DSA_COMPLAINT_STATUSES = ['received', 'decided'] as const;
export type DsaComplaintStatus = (typeof DSA_COMPLAINT_STATUSES)[number];

/** A complaint's outcome: the original decision stands, or it is reversed. */
export const DSA_COMPLAINT_OUTCOMES = ['upheld', 'reversed'] as const;
export type DsaComplaintOutcome = (typeof DSA_COMPLAINT_OUTCOMES)[number];

/** Who may be flagged as trusted (Art. 22): an email address or an Oxy account. */
export const TRUSTED_FLAGGER_IDENTIFIER_KINDS = ['email', 'oxy_user'] as const;
export type TrustedFlaggerIdentifierKind = (typeof TRUSTED_FLAGGER_IDENTIFIER_KINDS)[number];

/** Where a person goes to challenge a decision: one address, stated once. */
export const DSA_COMPLAINTS_EMAIL = 'legal@oxy.so';

/** Months a seller has to lodge a complaint (Art. 20(1)). */
export const DSA_COMPLAINT_WINDOW_MONTHS = 6;

/** What anybody submits. `reporterName` and `reporterEmail` are optional for child-abuse reports (Art. 16(2)(c)). */
export interface SubmitDsaNoticeInput {
  subjectType: AbuseReportedType;
  subjectId: string;
  /** The exact URL of the content (Art. 16(2)(b)). */
  exactUrl: string;
  reasonKind: DsaNoticeReasonKind;
  /** A sufficiently substantiated explanation of why it is illegal or against the rules (Art. 16(2)(a)). */
  explanation: string;
  reporterName?: string;
  reporterEmail?: string;
  /** The notifier says this is child sexual abuse material: identity becomes optional. */
  csam?: boolean;
  /** The bona fide declaration that the notice is accurate and complete (Art. 16(2)(d)). */
  goodFaithDeclared: boolean;
}

/** The confirmation of receipt (Art. 16(4)). */
export interface DsaNoticeReceipt {
  reference: string;
  receivedAt: string;
  status: DsaNoticeStatus;
}

/** How a person may challenge a decision, stated on every statement (Art. 17(3)(f)). */
export interface DsaRedress {
  /** The internal complaint system (Art. 20), free of charge. */
  internalComplaint: { email: string; withinMonths: number };
  /** A certified out-of-court dispute settlement body (Art. 21). */
  outOfCourtBody: true;
  /** A court. */
  court: true;
}

/** The statement of reasons, as its recipient sees it. Never names a notifier. */
export interface StatementOfReasonsDTO {
  reference: string;
  decision: DsaDecision;
  subjectType: AbuseReportedType;
  subjectId: string;
  /** The facts and circumstances relied on (Art. 17(3)(b)). */
  facts: string;
  ground: { kind: DsaStatementGround; detail: string };
  /** Whether automated means detected the content, and whether one took the decision (Art. 17(3)(c)). */
  automatedDetection: boolean;
  automatedDecision: boolean;
  redress: DsaRedress;
  issuedAt: string;
}

/** What the notifier can read about their own notice by its reference. No personal data. */
export interface DsaNoticeStatusDTO {
  reference: string;
  status: DsaNoticeStatus;
  receivedAt: string;
  decidedAt?: string;
  /** The statement addressed to the notifier, once decided. */
  statement?: StatementOfReasonsDTO;
}

/** A complaint (Art. 20). Either a seller against a statement, or a notifier against a notice's outcome. */
export interface SubmitDsaComplaintInput {
  /** The reference on the statement of reasons or the notice. */
  reference: string;
  explanation: string;
  /** Needed when the complainant is not signed in. */
  complainantEmail?: string;
}

export interface DsaComplaintReceipt {
  reference: string;
  receivedAt: string;
  status: DsaComplaintStatus;
}

/** An operator's decision on a notice. */
export interface DecideDsaNoticeInput {
  decision: DsaDecision;
  facts: string;
  ground: { kind: DsaStatementGround; detail: string };
  automatedDetection?: boolean;
}
