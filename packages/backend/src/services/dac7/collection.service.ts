/**
 * The DAC7 due-diligence workflow (Annex V, Section II.C): an initial request, up to
 * two reminders, and — only after both, and only 60 days after the request — the
 * closure or withholding the Directive allows.
 *
 * ## "Withholding" here is not a payout
 *
 * Mercaria does not hold seller funds (Stripe does, on the seller's own connected
 * account), and this code touches no Stripe setting. An `actioned` request stops NEW
 * sales: the publish gate refuses it and checkout refuses its offers, inside the same
 * refusal a paused store gets. That is what Mercaria can withhold. Providing the
 * information lifts it at once.
 *
 * ## Nothing emails
 *
 * There is no outbound email path, so a request and each reminder is an in-app
 * notification to the seller (a store's owning account for a store), and the seller's
 * own settings screen shows the open request. The schedule is the operator's to run
 * (`/internal/dac7/requests/*`): no worker, flag or variable was added.
 */

import type { Dac7OwnerType } from '@mercaria/shared-types';
import {
  DAC7_ACTION_AFTER_DAYS,
  DAC7_FIRST_REMINDER_AFTER_DAYS,
  DAC7_SECOND_REMINDER_AFTER_DAYS,
} from '@mercaria/shared-types';
import { getDb } from '../../db/postgres.js';
import {
  findActionedOwners,
  findOwnersWithTaxProfile,
  findQuartersForYear,
  insertRequest,
  listRequests,
  markRequestActioned,
  setReminder,
  type CollectionRequestRecord,
} from '../../db/dac7/dac7Repository.js';
import { findStoreById } from '../../db/stores/storeRepository.js';
import { sendNotification } from '../../lib/notification-service.js';
import { log } from '../../lib/logger.js';
import { buildYearSummary, toQuarterDTO } from './summary.js';

const DAY = 86_400_000;

/** Whom to tell: the person, or the store's owning Oxy account. */
async function recipientFor(
  ownerType: Dac7OwnerType,
  ownerId: string,
): Promise<string | undefined> {
  if (ownerType === 'user') return ownerId;
  return (await findStoreById(ownerId))?.oxyAccountId;
}

async function notifyRequest(
  request: Pick<CollectionRequestRecord, 'ownerType' | 'ownerId' | 'year'>,
  kind: 'request' | 'first_reminder' | 'second_reminder',
): Promise<void> {
  try {
    const userId = await recipientFor(request.ownerType, request.ownerId);
    if (!userId) return;
    await sendNotification({
      userId,
      type: 'oxy_service',
      title:
        kind === 'request'
          ? 'We need your tax information'
          : 'Reminder: we need your tax information',
      body:
        `EU rules (DAC7) require Mercaria to report some sellers' sales for ${request.year}. ` +
        'Please add your tax details in your seller settings. ' +
        (kind === 'second_reminder'
          ? `If we still have nothing after ${DAC7_ACTION_AFTER_DAYS} days from our first request, ` +
            'we may have to stop new sales until you do.'
          : ''),
      priority: 'high',
      data: { dac7Year: request.year, dac7Kind: kind },
    });
  } catch (err) {
    // The request is recorded; a message that failed is retried by the next sweep's reminder.
    log.general.warn({ err, ownerId: request.ownerId }, '[DAC7] failed to notify seller');
  }
}

/**
 * Ask every reportable seller of `year` who has no tax profile and no request yet.
 * Idempotent: the unique (owner, year) key makes a second run a no-op.
 */
export async function openRequestsForYear(
  year: number,
  now: Date = new Date(),
): Promise<{ opened: number }> {
  const quarters = await findQuartersForYear(year);
  const byOwner = new Map<string, ReturnType<typeof toQuarterDTO>[]>();
  for (const row of quarters) {
    const key = `${row.ownerType}:${row.ownerId}`;
    byOwner.set(key, [...(byOwner.get(key) ?? []), toQuarterDTO(row)]);
  }
  const reportable = [...byOwner.entries()].filter(
    ([, rows]) => buildYearSummary(year, rows, false).reportable,
  );
  const owners = reportable.map(([key]) => {
    const [ownerType, ...rest] = key.split(':');
    return { ownerType: ownerType as Dac7OwnerType, ownerId: rest.join(':') };
  });
  const withProfile = new Set<string>();
  for (const ownerType of ['user', 'store'] as const) {
    const ids = owners
      .filter((owner) => owner.ownerType === ownerType)
      .map((owner) => owner.ownerId);
    for (const id of await findOwnersWithTaxProfile(ownerType, ids))
      withProfile.add(`${ownerType}:${id}`);
  }

  let opened = 0;
  for (const owner of owners) {
    if (withProfile.has(`${owner.ownerType}:${owner.ownerId}`)) continue;
    const row = await insertRequest(getDb(), { ...owner, year, initialRequestAt: now });
    if (!row) continue;
    opened += 1;
    await notifyRequest(row, 'request');
  }
  return { opened };
}

/** Whether a request is due its next reminder at `now`. Pure. */
export function nextReminderDue(
  request: Pick<
    CollectionRequestRecord,
    'status' | 'initialRequestAt' | 'firstReminderAt' | 'secondReminderAt'
  >,
  now: Date,
): 'first' | 'second' | null {
  if (request.status !== 'requested') return null;
  if (request.firstReminderAt === null) {
    return now.getTime() >=
      request.initialRequestAt.getTime() + DAC7_FIRST_REMINDER_AFTER_DAYS * DAY
      ? 'first'
      : null;
  }
  if (request.secondReminderAt === null) {
    return now.getTime() >=
      request.firstReminderAt.getTime() + DAC7_SECOND_REMINDER_AFTER_DAYS * DAY
      ? 'second'
      : null;
  }
  return null;
}

/** Whether the closure or withholding a request allows is permitted at `now`. Pure. */
export function actionAllowed(
  request: Pick<
    CollectionRequestRecord,
    'status' | 'initialRequestAt' | 'firstReminderAt' | 'secondReminderAt'
  >,
  now: Date,
): boolean {
  return (
    request.status === 'requested' &&
    request.firstReminderAt !== null &&
    request.secondReminderAt !== null &&
    now.getTime() >= request.initialRequestAt.getTime() + DAC7_ACTION_AFTER_DAYS * DAY
  );
}

/** Send every reminder that is due. Returns how many of each. */
export async function sendDueReminders(
  now: Date = new Date(),
): Promise<{ first: number; second: number }> {
  const counts = { first: 0, second: 0 };
  for (const request of await listRequests({ status: 'requested' })) {
    const due = nextReminderDue(request, now);
    if (due === null) continue;
    if (!(await setReminder(getDb(), request.id, due, now))) continue;
    counts[due] += 1;
    await notifyRequest(request, due === 'first' ? 'first_reminder' : 'second_reminder');
  }
  return counts;
}

/**
 * An operator stops new sales for every seller whose request is now allowed an
 * action. The database refuses it sooner (`dac7_collection_requests_action_after_60_days_check`);
 * this selects only what is permitted, so a refusal is never the control flow.
 */
export async function applyOverdueActions(
  operatorOxyUserId: string,
  action: 'restrict_sales' | 'close' = 'restrict_sales',
  now: Date = new Date(),
): Promise<{ actioned: number }> {
  let actioned = 0;
  for (const request of await listRequests({ status: 'requested' })) {
    if (!actionAllowed(request, now)) continue;
    if (
      await markRequestActioned(getDb(), request.id, { action, actionedAt: now, operatorOxyUserId })
    ) {
      actioned += 1;
    }
  }
  return { actioned };
}

/** Which of these sellers (`store:<id>` / `user:<id>`) are under a DAC7 stop? */
export async function findDac7StoppedSellerKeys(sellerKeys: readonly string[]): Promise<string[]> {
  const owners = sellerKeys.flatMap((key) => {
    for (const ownerType of ['store', 'user'] as const) {
      const prefix = `${ownerType}:`;
      if (key.startsWith(prefix) && key.length > prefix.length) {
        return [{ ownerType, ownerId: key.slice(prefix.length) }];
      }
    }
    return [];
  });
  return findActionedOwners(owners);
}
