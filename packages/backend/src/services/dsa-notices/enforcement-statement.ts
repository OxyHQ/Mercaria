/**
 * The statement of reasons for an enforcement moderation already decided (DSA
 * Art. 17), so a seller whose listing CrowdSource's reviewers restricted is told
 * what happened and how to challenge it, and not only that a listing "needs
 * changes".
 *
 * Best-effort and AFTER the enforcement committed, for the reason
 * `seller-notification.ts` states: the listing IS down, and a failed message must
 * not undo or repeat it. It carries no reporter and no reviewer detail — the
 * facts are Mercaria's own words — and a decision CrowdSource's reviewers took is
 * not an automated one.
 */

import type { AbuseReportedType, DsaDecision } from '@mercaria/shared-types';
import { getDb } from '../../db/postgres.js';
import { findListingById } from '../../db/catalog/listingRepository.js';
import { findStoreById } from '../../db/stores/storeRepository.js';
import { findReviewById } from '../../db/reviews/reviewRepository.js';
import { insertStatement } from '../../db/dsaNotices/dsaNoticeRepository.js';
import { sendNotification } from '../../lib/notification-service.js';
import { log } from '../../lib/logger.js';
import { newReference } from './references.js';

const DECISION_FOR_ACTION: Readonly<Record<string, DsaDecision | undefined>> = {
  restrict: 'restricted',
  request_changes: 'changes_requested',
};

async function ownerOf(type: AbuseReportedType, id: string): Promise<string | undefined> {
  if (type === 'seller') return id;
  if (type === 'store') return (await findStoreById(id))?.oxyAccountId;
  if (type === 'review') return (await findReviewById(id))?.authorOxyUserId;
  const listing = await findListingById(id);
  if (!listing) return undefined;
  if (listing.ownerType === 'user') return listing.oxyUserId ?? undefined;
  return listing.storeId ? (await findStoreById(listing.storeId))?.oxyAccountId : undefined;
}

/** Issue the seller's statement for an applied `restrict` or `request_changes`. Never throws. */
export async function issueEnforcementStatement(
  action: string,
  subject: { type: AbuseReportedType; id: string },
): Promise<void> {
  const decision = DECISION_FOR_ACTION[action];
  if (!decision) return;
  try {
    const recipient = await ownerOf(subject.type, subject.id);
    const row = await insertStatement(getDb(), {
      reference: newReference('SR'),
      noticeId: null,
      recipientKind: 'seller',
      recipientOxyUserId: recipient ?? null,
      subjectType: subject.type,
      subjectId: subject.id,
      decision,
      facts:
        'After a report, this item was reviewed and found not to meet the marketplace rules. ' +
        (decision === 'changes_requested'
          ? 'It has been moved back to drafts so you can change it and publish it again.'
          : 'It is no longer available to buyers.'),
      groundKind: 'terms_and_conditions',
      groundDetail: 'The Oxy Terms and Conditions and the Acceptable Use Policy.',
      automatedDetection: false,
      automatedDecision: false,
      issuedByOxyUserId: null,
    });
    if (recipient) {
      await sendNotification({
        userId: recipient,
        type: 'oxy_service',
        title: 'A decision about your listing',
        body:
          'Mercaria has issued a statement of reasons. You can read it and, if you disagree, ' +
          `challenge it free of charge. Reference ${row.reference}.`,
        priority: 'high',
        data: { statementReference: row.reference },
      });
    }
  } catch (err) {
    log.moderation.warn(
      { err, subjectType: subject.type, subjectId: subject.id },
      '[DSA] failed to issue the statement of reasons for an enforcement',
    );
  }
}
