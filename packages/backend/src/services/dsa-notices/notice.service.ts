/**
 * Notice and action (DSA Art. 16), statements of reasons (Art. 17) and
 * complaints (Art. 20). See `docs/dsa-notices.md`.
 *
 * ## Three rules that shape the code
 *
 * 1. **The notifier's identity never reaches the notified.** A statement of
 *    reasons carries facts and ground, never who reported. The two statements a
 *    decision creates (one for the seller, one for the notifier) are separate rows.
 * 2. **A decision that takes something down goes through the SAME effects
 *    moderation already uses** (`restrictListing`, `hideReview`,
 *    `requestListingChanges`), so the escapes `docs/moderation.md` closed stay closed.
 *    A notice decision is NOT a `moderation_enforcements` row, so `restoreSubject`
 *    cannot relist it: reversing one is a complaint outcome, and it relists through
 *    the same conditional status write the restore uses.
 * 3. **Nothing here emails.** Mercaria has no outbound email path, so the receipt
 *    is the reference shown on screen (and stored) and the outcome is read at
 *    `/notices/<reference>`. A seller with an Oxy account is also notified in-app.
 */

import type {
  AbuseReportedType,
  DecideDsaNoticeInput,
  DsaComplaintReceipt,
  DsaNoticeReceipt,
  DsaNoticeStatusDTO,
  DsaRedress,
  StatementOfReasonsDTO,
  SubmitDsaComplaintInput,
  SubmitDsaNoticeInput,
} from '@mercaria/shared-types';
import { DSA_COMPLAINT_WINDOW_MONTHS, DSA_COMPLAINTS_EMAIL } from '@mercaria/shared-types';
import { getDb } from '../../db/postgres.js';
import { findListingById, setListingStatusIfIn } from '../../db/catalog/listingRepository.js';
import { findStoreById } from '../../db/stores/storeRepository.js';
import { findReviewById } from '../../db/reviews/reviewRepository.js';
import {
  decideComplaint,
  findActiveTrustedFlagger,
  findComplaintById,
  findNoticeById,
  findNoticeByReference,
  findNotifierStatement,
  findStatementById,
  findStatementByReference,
  insertComplaint,
  insertNotice,
  insertStatement,
  markNoticeDecided,
  markNoticeUnderReview,
  type DsaComplaintRecord,
  type StatementRecord,
} from '../../db/dsaNotices/dsaNoticeRepository.js';
import { requestNativeOfferSync } from '../offers/native-offer.service.js';
import {
  hideReview,
  requestListingChanges,
  restrictListing,
} from '../moderation/enforcement.service.js';
import { sendNotification } from '../../lib/notification-service.js';
import { log } from '../../lib/logger.js';
import { conflict, forbidden, notFound, validationError } from '../../lib/errors/error-codes.js';
import { newReference } from './references.js';

function addMonths(date: Date, months: number): Date {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

export const DSA_REDRESS: DsaRedress = {
  internalComplaint: {
    email: DSA_COMPLAINTS_EMAIL,
    withinMonths: DSA_COMPLAINT_WINDOW_MONTHS,
  },
  outOfCourtBody: true,
  court: true,
};

export function toStatementDTO(row: StatementRecord): StatementOfReasonsDTO {
  return {
    reference: row.reference,
    decision: row.decision,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    facts: row.facts,
    ground: { kind: row.groundKind, detail: row.groundDetail },
    automatedDetection: row.automatedDetection,
    automatedDecision: row.automatedDecision,
    redress: DSA_REDRESS,
    issuedAt: row.createdAt.toISOString(),
  };
}

/* ── submitting a notice ──────────────────────────────────────────────────── */

function parseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw validationError('exactUrl must be a full URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw validationError('exactUrl must be an http(s) URL');
  }
  return url.toString();
}

/** Anybody may submit, signed in or not. Returns the receipt (Art. 16(4)). */
export async function submitNotice(
  input: SubmitDsaNoticeInput,
  caller: { oxyUserId?: string },
  now: Date = new Date(),
): Promise<DsaNoticeReceipt> {
  if (!input.goodFaithDeclared) {
    throw validationError('The declaration that the notice is accurate and complete is required');
  }
  const csam = input.csam === true;
  const reporterName = input.reporterName?.trim() || undefined;
  const reporterEmail = input.reporterEmail?.trim().toLowerCase() || undefined;
  if (!csam && (!reporterName || !reporterEmail)) {
    throw validationError(
      'Your name and email address are required, except for child abuse reports',
    );
  }

  const trusted =
    (reporterEmail && (await findActiveTrustedFlagger('email', reporterEmail))) ||
    (caller.oxyUserId && (await findActiveTrustedFlagger('oxy_user', caller.oxyUserId))) ||
    null;

  const row = await insertNotice(getDb(), {
    reference: newReference('NA'),
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    exactUrl: parseUrl(input.exactUrl),
    reasonKind: input.reasonKind,
    explanation: input.explanation.trim(),
    // A child-abuse notice that volunteers no identity stores none; one that does
    // keeps it, because an operator may need to ask a question.
    reporterName: reporterName ?? null,
    reporterEmail: reporterEmail ?? null,
    reporterOxyUserId: caller.oxyUserId ?? null,
    csam,
    goodFaithDeclaredAt: now,
    priority: trusted !== null,
  });
  return { reference: row.reference, receivedAt: row.createdAt.toISOString(), status: row.status };
}

/** What the notifier reads at `/notices/<reference>`. No personal data. */
export async function getNoticeStatus(reference: string): Promise<DsaNoticeStatusDTO> {
  const notice = await findNoticeByReference(reference);
  if (!notice) throw notFound('No such notice');
  const statement = notice.status === 'decided' ? await findNotifierStatement(notice.id) : null;
  return {
    reference: notice.reference,
    status: notice.status,
    receivedAt: notice.createdAt.toISOString(),
    ...(notice.decidedAt ? { decidedAt: notice.decidedAt.toISOString() } : {}),
    ...(statement ? { statement: toStatementDTO(statement) } : {}),
  };
}

/* ── deciding ─────────────────────────────────────────────────────────────── */

/** Who is told about a decision on this subject: the seller's (or the store owner's) Oxy account. */
async function resolveSubjectOwner(
  subjectType: AbuseReportedType,
  subjectId: string,
): Promise<string | undefined> {
  if (subjectType === 'seller') return subjectId;
  if (subjectType === 'store') return (await findStoreById(subjectId))?.oxyAccountId;
  if (subjectType === 'listing') {
    const listing = await findListingById(subjectId);
    if (!listing) return undefined;
    if (listing.ownerType === 'user') return listing.oxyUserId ?? undefined;
    return listing.storeId ? (await findStoreById(listing.storeId))?.oxyAccountId : undefined;
  }
  return (await findReviewById(subjectId))?.authorOxyUserId;
}

/** Carry out what a decision says, through the effects moderation already owns. */
async function applyDecision(
  decision: DecideDsaNoticeInput['decision'],
  subjectType: AbuseReportedType,
  subjectId: string,
): Promise<void> {
  if (decision === 'no_action') return;
  if (subjectType === 'listing') {
    if (decision === 'changes_requested') await requestListingChanges(subjectId);
    else await restrictListing(subjectId);
  } else if (subjectType === 'review' && decision !== 'changes_requested') {
    await hideReview(subjectId);
  }
  // A seller or store decision is recorded and told; restricting an account is the
  // operator's own act through the payments and trader desks, which keep their own audit.
}

/**
 * An operator decides a notice: one statement to the seller (unless `no_action`),
 * one to the notifier, the effect, and a notification. The two statements and the
 * status change commit together; the effect and the notification follow.
 */
export async function decideNotice(
  noticeId: string,
  operatorOxyUserId: string,
  input: DecideDsaNoticeInput,
  now: Date = new Date(),
): Promise<{ sellerStatement?: StatementOfReasonsDTO; notifierStatement: StatementOfReasonsDTO }> {
  const notice = await findNoticeById(noticeId);
  if (!notice) throw notFound('No such notice');
  if (notice.status === 'decided') throw conflict('This notice has already been decided');
  const recipient = await resolveSubjectOwner(notice.subjectType, notice.subjectId);

  const base = {
    noticeId: notice.id,
    subjectType: notice.subjectType,
    subjectId: notice.subjectId,
    decision: input.decision,
    facts: input.facts,
    groundKind: input.ground.kind,
    groundDetail: input.ground.detail,
    automatedDetection: input.automatedDetection === true,
    // An operator took this decision. A decision made by automated means alone is
    // not something this path produces.
    automatedDecision: false,
    issuedByOxyUserId: operatorOxyUserId,
  } as const;

  const { seller, notifier } = await getDb().transaction(async (tx) => {
    const won = await markNoticeDecided(tx, notice.id, operatorOxyUserId, now);
    if (!won) throw conflict('This notice has already been decided');
    const sellerRow =
      input.decision === 'no_action'
        ? undefined
        : await insertStatement(tx, {
            ...base,
            reference: newReference('SR'),
            recipientKind: 'seller',
            recipientOxyUserId: recipient ?? null,
          });
    const notifierRow = await insertStatement(tx, {
      ...base,
      reference: newReference('SR'),
      recipientKind: 'notifier',
      recipientOxyUserId: notice.reporterOxyUserId,
    });
    return { seller: sellerRow, notifier: notifierRow };
  });

  // After the commit: the statements are the record, the effect and the message follow.
  try {
    await applyDecision(input.decision, notice.subjectType, notice.subjectId);
  } catch (err) {
    log.moderation.error(
      { err, noticeId: notice.id, decision: input.decision },
      '[DSA] a decision was recorded but its effect failed; an operator must apply it',
    );
  }
  if (seller && recipient) await notifyStatement(recipient, seller);
  if (notice.reporterOxyUserId) await notifyStatement(notice.reporterOxyUserId, notifier);

  return {
    ...(seller ? { sellerStatement: toStatementDTO(seller) } : {}),
    notifierStatement: toStatementDTO(notifier),
  };
}

async function notifyStatement(userId: string, statement: StatementRecord): Promise<void> {
  try {
    await sendNotification({
      userId,
      type: 'oxy_service',
      title: 'A decision about your case',
      body:
        'Mercaria has issued a statement of reasons. You can read it and, if you disagree, ' +
        `challenge it free of charge. Reference ${statement.reference}.`,
      priority: 'high',
      data: { statementReference: statement.reference },
    });
  } catch (err) {
    // A failed message must not undo a decision that is already recorded.
    log.moderation.warn(
      { err, reference: statement.reference },
      '[DSA] failed to notify recipient',
    );
  }
}

export async function startReview(noticeId: string): Promise<void> {
  await markNoticeUnderReview(noticeId);
}

/* ── complaints ───────────────────────────────────────────────────────────── */

/**
 * A complaint about a statement of reasons (Art. 20), from the web form.
 *
 * Who may complain: the seller the statement is addressed to (signed in), or the
 * notifier it is addressed to — signed in, or anonymous with the email they gave
 * the notice. Within six months of the statement.
 */
export async function submitComplaint(
  input: SubmitDsaComplaintInput,
  caller: { oxyUserId?: string },
  now: Date = new Date(),
): Promise<DsaComplaintReceipt> {
  const statement = await findStatementByReference(input.reference);
  if (!statement) throw notFound('No such statement of reasons');
  if (now > addMonths(statement.createdAt, DSA_COMPLAINT_WINDOW_MONTHS)) {
    throw conflict(
      `The ${DSA_COMPLAINT_WINDOW_MONTHS}-month window to complain about this decision has passed. ` +
        `Write to ${DSA_COMPLAINTS_EMAIL}.`,
    );
  }

  const email = input.complainantEmail?.trim().toLowerCase();
  let allowed = caller.oxyUserId !== undefined && statement.recipientOxyUserId === caller.oxyUserId;
  if (!allowed && statement.recipientKind === 'notifier' && statement.noticeId && email) {
    const notice = await findNoticeById(statement.noticeId);
    allowed = notice?.reporterEmail === email;
  }
  if (!allowed) throw forbidden('This statement of reasons was not addressed to you');
  if (!caller.oxyUserId && !email) {
    throw validationError('An email address is required to follow up on your complaint');
  }

  const row = await insertComplaint(getDb(), {
    reference: newReference('CP'),
    statementId: statement.id,
    channel: 'web',
    complainantOxyUserId: caller.oxyUserId ?? null,
    complainantEmail: email ?? null,
    explanation: input.explanation.trim(),
  });
  return { reference: row.reference, receivedAt: row.createdAt.toISOString(), status: row.status };
}

/** An operator logs a complaint that arrived by email to legal@oxy.so (Art. 20). */
export async function logEmailComplaint(
  operatorOxyUserId: string,
  input: { statementReference: string; complainantEmail: string; explanation: string },
): Promise<DsaComplaintReceipt> {
  const statement = await findStatementByReference(input.statementReference);
  if (!statement) throw notFound('No such statement of reasons');
  const row = await insertComplaint(getDb(), {
    reference: newReference('CP'),
    statementId: statement.id,
    channel: 'email',
    complainantEmail: input.complainantEmail.trim().toLowerCase(),
    explanation: input.explanation.trim(),
    loggedByOxyUserId: operatorOxyUserId,
  });
  return { reference: row.reference, receivedAt: row.createdAt.toISOString(), status: row.status };
}

/**
 * An operator decides a complaint. `reversed` undoes the decision: a restricted
 * listing is relisted through the conditional status write the moderation restore
 * uses, so a listing that moved on since is not overwritten.
 */
export async function decideComplaintOutcome(
  complaintId: string,
  operatorOxyUserId: string,
  input: { outcome: 'upheld' | 'reversed'; reason: string },
  now: Date = new Date(),
): Promise<DsaComplaintRecord> {
  const complaint = await findComplaintById(complaintId);
  if (!complaint) throw notFound('No such complaint');
  const statement = await findStatementById(complaint.statementId);
  if (!statement) throw notFound('No such statement of reasons');

  const won = await decideComplaint(
    getDb(),
    complaint.id,
    { ...input, outcomeReason: input.reason, operatorOxyUserId },
    now,
  );
  if (!won) throw conflict('This complaint has already been decided');

  if (
    input.outcome === 'reversed' &&
    statement.subjectType === 'listing' &&
    (statement.decision === 'restricted' || statement.decision === 'removed')
  ) {
    const restored = await setListingStatusIfIn(statement.subjectId, 'active', ['restricted']);
    if (restored) await requestNativeOfferSync(statement.subjectId, getDb());
  }
  if (complaint.complainantOxyUserId) {
    await notifyComplaintOutcome(
      complaint.complainantOxyUserId,
      complaint.reference,
      input.outcome,
    );
  }
  return (await findComplaintById(complaint.id)) ?? complaint;
}

async function notifyComplaintOutcome(
  userId: string,
  reference: string,
  outcome: 'upheld' | 'reversed',
): Promise<void> {
  try {
    await sendNotification({
      userId,
      type: 'oxy_service',
      title: 'Your complaint has been decided',
      body:
        outcome === 'reversed'
          ? `We reviewed complaint ${reference} and reversed the decision.`
          : `We reviewed complaint ${reference} and the decision stands. You may still use an ` +
            'out-of-court dispute settlement body or go to court.',
      priority: 'high',
      data: { complaintReference: reference },
    });
  } catch (err) {
    log.moderation.warn({ err, reference }, '[DSA] failed to notify complainant');
  }
}
