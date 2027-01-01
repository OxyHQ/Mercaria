/**
 * Notice and action, statements of reasons and complaints (DSA Articles 16, 17,
 * 20 and 22; P2B Regulation Article 4). See `docs/dsa-notices.md`.
 *
 * ## Why this is not `abuse_reports`
 *
 * `abuse_reports` is the SIGNED-IN path to CrowdSource: one report per reporter
 * and object, an Oxy account on every row. A notice needs no account, so it cannot
 * carry that key; folding both into one table would either weaken the report's
 * uniqueness or force a synthetic reporter id, which is the mistake ADR 0003
 * refuses for guests. They are two doors onto the same review, kept as two tables.
 *
 * ## Append-only and what is protected
 *
 * A statement of reasons is a record of what was told to whom, so it is
 * append-only (trigger). `reporter_name` and `reporter_email` are personal data on
 * an operator-read table and are in `PROTECTED_COLUMNS`. A notifier's identity is
 * NEVER returned to the notified seller, by construction: no statement column
 * carries it.
 */

import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { createdAt, generatedId, timestamptz, updatedAt } from '@oxy.so/db';
import {
  ABUSE_REPORTED_TYPES,
  DSA_COMPLAINT_CHANNELS,
  DSA_COMPLAINT_OUTCOMES,
  DSA_COMPLAINT_STATUSES,
  DSA_DECISIONS,
  DSA_NOTICE_REASON_KINDS,
  DSA_NOTICE_STATUSES,
  DSA_STATEMENT_GROUNDS,
  DSA_STATEMENT_RECIPIENT_KINDS,
  TRUSTED_FLAGGER_IDENTIFIER_KINDS,
} from '@mercaria/shared-types';
import { asEnumValues, checkOneOf } from './columns';

const MAX_TEXT = 500;
const MAX_LONG_TEXT = 5_000;

/** `dsa_notices` — a notice anybody may submit, with no account. */
export const dsaNotices = pgTable(
  'dsa_notices',
  {
    id: generatedId(),
    /** The public, unguessable reference the notifier is given (Art. 16(4)). */
    reference: text().notNull(),
    subjectType: text({ enum: asEnumValues(ABUSE_REPORTED_TYPES) }).notNull(),
    /** The reported object — polymorphic by `subject_type`, no foreign key. */
    subjectId: text().notNull(),
    exactUrl: text().notNull(),
    reasonKind: text({ enum: asEnumValues(DSA_NOTICE_REASON_KINDS) }).notNull(),
    explanation: text().notNull(),
    /** PROTECTED. Optional only when `csam` is set (Art. 16(2)(c)). */
    reporterName: text(),
    /** PROTECTED. Lowercased on write. */
    reporterEmail: text(),
    /** An Oxy account id, when the notifier was signed in. No foreign key. */
    reporterOxyUserId: text(),
    csam: boolean().notNull().default(false),
    goodFaithDeclaredAt: timestamptz().notNull(),
    /** Set when the notifier matched a `trusted_flaggers` row: the queue orders on it (Art. 22). */
    priority: boolean().notNull().default(false),
    status: text({ enum: asEnumValues(DSA_NOTICE_STATUSES) })
      .notNull()
      .default('received'),
    decidedAt: timestamptz(),
    decidedByOxyUserId: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('dsa_notices_reference_key').on(t.reference),
    checkOneOf('dsa_notices_subject_type_check', t.subjectType, ABUSE_REPORTED_TYPES),
    checkOneOf('dsa_notices_reason_kind_check', t.reasonKind, DSA_NOTICE_REASON_KINDS),
    checkOneOf('dsa_notices_status_check', t.status, DSA_NOTICE_STATUSES),
    // Name and email are required for every notice EXCEPT a child-abuse one.
    check(
      'dsa_notices_identity_check',
      sql`${t.csam} or (${t.reporterName} is not null and ${t.reporterEmail} is not null)`,
    ),
    check(
      'dsa_notices_decided_check',
      sql`(${t.status} = 'decided') = (${t.decidedAt} is not null)`,
    ),
    check(
      'dsa_notices_text_length_check',
      sql`length(${t.explanation}) <= ${sql.raw(String(MAX_LONG_TEXT))}
        and length(${t.exactUrl}) <= 2048
        and (${t.reporterName} is null or length(${t.reporterName}) <= ${sql.raw(String(MAX_TEXT))})
        and (${t.reporterEmail} is null or length(${t.reporterEmail}) <= 320)`,
    ),
    /** The operator queue: priority first, then oldest. */
    index('dsa_notices_queue_idx').on(t.status, t.priority.desc(), t.createdAt),
    index('dsa_notices_subject_idx').on(t.subjectType, t.subjectId),
  ],
);

/** `trusted_flaggers` — whose notices jump the queue (Art. 22). Managed by operators. */
export const trustedFlaggers = pgTable(
  'trusted_flaggers',
  {
    id: generatedId(),
    identifierKind: text({ enum: asEnumValues(TRUSTED_FLAGGER_IDENTIFIER_KINDS) }).notNull(),
    /** A lowercased email address or an Oxy account id. */
    identifier: text().notNull(),
    name: text().notNull(),
    awardedByOxyUserId: text().notNull(),
    awardedAt: timestamptz().notNull(),
    revokedAt: timestamptz(),
    createdAt: createdAt(),
  },
  (t) => [
    checkOneOf(
      'trusted_flaggers_identifier_kind_check',
      t.identifierKind,
      TRUSTED_FLAGGER_IDENTIFIER_KINDS,
    ),
    uniqueIndex('trusted_flaggers_identifier_key')
      .on(t.identifierKind, t.identifier)
      .where(sql`${t.revokedAt} is null`),
  ],
);

/** `dsa_statements_of_reasons` — what was decided and told (Art. 17). Append-only. */
export const dsaStatementsOfReasons = pgTable(
  'dsa_statements_of_reasons',
  {
    id: generatedId(),
    reference: text().notNull(),
    noticeId: text().references(() => dsaNotices.id, { onDelete: 'restrict' }),
    recipientKind: text({ enum: asEnumValues(DSA_STATEMENT_RECIPIENT_KINDS) }).notNull(),
    /** The seller's Oxy account (or a store's owning account). NULL for an anonymous notifier. */
    recipientOxyUserId: text(),
    subjectType: text({ enum: asEnumValues(ABUSE_REPORTED_TYPES) }).notNull(),
    subjectId: text().notNull(),
    decision: text({ enum: asEnumValues(DSA_DECISIONS) }).notNull(),
    facts: text().notNull(),
    groundKind: text({ enum: asEnumValues(DSA_STATEMENT_GROUNDS) }).notNull(),
    groundDetail: text().notNull(),
    automatedDetection: boolean().notNull().default(false),
    automatedDecision: boolean().notNull().default(false),
    issuedByOxyUserId: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('dsa_statements_of_reasons_reference_key').on(t.reference),
    checkOneOf('dsa_statements_subject_type_check', t.subjectType, ABUSE_REPORTED_TYPES),
    checkOneOf(
      'dsa_statements_recipient_kind_check',
      t.recipientKind,
      DSA_STATEMENT_RECIPIENT_KINDS,
    ),
    checkOneOf('dsa_statements_decision_check', t.decision, DSA_DECISIONS),
    checkOneOf('dsa_statements_ground_kind_check', t.groundKind, DSA_STATEMENT_GROUNDS),
    check(
      'dsa_statements_text_length_check',
      sql`length(${t.facts}) <= ${sql.raw(String(MAX_LONG_TEXT))}
        and length(${t.groundDetail}) <= ${sql.raw(String(MAX_LONG_TEXT))}`,
    ),
    index('dsa_statements_recipient_idx').on(t.recipientOxyUserId, t.createdAt.desc()),
    index('dsa_statements_notice_idx').on(t.noticeId),
    index('dsa_statements_subject_idx').on(t.subjectType, t.subjectId),
  ],
);

/** `dsa_complaints` — a challenge to a decision (Art. 20), from the web form or legal@oxy.so. */
export const dsaComplaints = pgTable(
  'dsa_complaints',
  {
    id: generatedId(),
    reference: text().notNull(),
    /** The statement being challenged. */
    statementId: text()
      .notNull()
      .references(() => dsaStatementsOfReasons.id, { onDelete: 'restrict' }),
    channel: text({ enum: asEnumValues(DSA_COMPLAINT_CHANNELS) }).notNull(),
    complainantOxyUserId: text(),
    /** PROTECTED. Required when the complainant is not signed in. */
    complainantEmail: text(),
    explanation: text().notNull(),
    status: text({ enum: asEnumValues(DSA_COMPLAINT_STATUSES) })
      .notNull()
      .default('received'),
    outcome: text({ enum: asEnumValues(DSA_COMPLAINT_OUTCOMES) }),
    outcomeReason: text(),
    decidedAt: timestamptz(),
    decidedByOxyUserId: text(),
    /** For an email complaint an operator logged: who logged it. */
    loggedByOxyUserId: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('dsa_complaints_reference_key').on(t.reference),
    checkOneOf('dsa_complaints_channel_check', t.channel, DSA_COMPLAINT_CHANNELS),
    checkOneOf('dsa_complaints_status_check', t.status, DSA_COMPLAINT_STATUSES),
    checkOneOf('dsa_complaints_outcome_check', t.outcome, DSA_COMPLAINT_OUTCOMES),
    check(
      'dsa_complaints_contact_check',
      sql`${t.complainantOxyUserId} is not null or ${t.complainantEmail} is not null`,
    ),
    check(
      'dsa_complaints_decided_check',
      sql`(${t.status} = 'decided') = (${t.outcome} is not null and ${t.decidedAt} is not null)`,
    ),
    check(
      'dsa_complaints_text_length_check',
      sql`length(${t.explanation}) <= ${sql.raw(String(MAX_LONG_TEXT))}`,
    ),
    index('dsa_complaints_status_created_at_idx').on(t.status, t.createdAt),
    index('dsa_complaints_statement_idx').on(t.statementId),
  ],
);
