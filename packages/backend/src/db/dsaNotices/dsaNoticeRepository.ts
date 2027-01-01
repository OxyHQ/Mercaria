/**
 * Notices, trusted flaggers, statements of reasons and complaints (DSA Art. 16,
 * 17, 20, 22). The statements are append-only at the database; this module only
 * inserts into them.
 *
 * Reads that an operator or a notifier sees name their columns: a notice's
 * `reporter_name` / `reporter_email` are PROTECTED, and the notifier-facing read
 * (`findNoticeByReference`) returns a row type without them.
 */

import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import { getTableColumns } from 'drizzle-orm';
import { publicColumns } from '@oxy.so/db/assert';
import type { AbuseReportedType, DsaNoticeStatus } from '@mercaria/shared-types';
import { getDb, type DatabaseOrTransaction } from '../postgres.js';
import { PROTECTED_COLUMNS } from '../protectedColumns.js';
import {
  dsaComplaints,
  dsaNotices,
  dsaStatementsOfReasons,
  trustedFlaggers,
} from '../schema/dsaNotices.js';

export type DsaNoticeRecord = InferSelectModel<typeof dsaNotices>;
export type DsaNoticePublicRecord = Omit<DsaNoticeRecord, 'reporterName' | 'reporterEmail'>;
export type StatementRecord = InferSelectModel<typeof dsaStatementsOfReasons>;
export type DsaComplaintRecord = InferSelectModel<typeof dsaComplaints>;
export type TrustedFlaggerRecord = InferSelectModel<typeof trustedFlaggers>;

const ALL_NOTICE_COLUMNS = getTableColumns(dsaNotices);
const ALL_COMPLAINT_COLUMNS = getTableColumns(dsaComplaints);

export async function insertNotice(
  db: DatabaseOrTransaction,
  values: Omit<typeof dsaNotices.$inferInsert, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<DsaNoticeRecord> {
  const [row] = await db.insert(dsaNotices).values(values).returning();
  return row;
}

/** A notifier's view of their own notice: no name, no email. */
export async function findNoticeByReference(
  reference: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<DsaNoticePublicRecord | null> {
  const [row] = await db
    .select(publicColumns(dsaNotices, PROTECTED_COLUMNS))
    .from(dsaNotices)
    .where(eq(dsaNotices.reference, reference))
    .limit(1);
  return row ?? null;
}

/** The operator's read: everything. */
export async function findNoticeById(
  id: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<DsaNoticeRecord | null> {
  const [row] = await db
    .select(ALL_NOTICE_COLUMNS)
    .from(dsaNotices)
    .where(eq(dsaNotices.id, id))
    .limit(1);
  return row ?? null;
}

/** The queue: trusted flaggers first, then oldest. */
export async function listNotices(
  filter: { status?: DsaNoticeStatus; limit: number },
  db: DatabaseOrTransaction = getDb(),
): Promise<DsaNoticeRecord[]> {
  return db
    .select(ALL_NOTICE_COLUMNS)
    .from(dsaNotices)
    .where(filter.status ? eq(dsaNotices.status, filter.status) : undefined)
    .orderBy(desc(dsaNotices.priority), asc(dsaNotices.createdAt))
    .limit(filter.limit);
}

export async function markNoticeUnderReview(
  id: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<void> {
  await db
    .update(dsaNotices)
    .set({ status: 'under_review', updatedAt: new Date() })
    .where(and(eq(dsaNotices.id, id), eq(dsaNotices.status, 'received')));
}

export async function markNoticeDecided(
  db: DatabaseOrTransaction,
  id: string,
  operatorOxyUserId: string,
  at: Date,
): Promise<boolean> {
  const rows = await db
    .update(dsaNotices)
    .set({
      status: 'decided',
      decidedAt: at,
      decidedByOxyUserId: operatorOxyUserId,
      updatedAt: at,
    })
    .where(and(eq(dsaNotices.id, id), sql`${dsaNotices.status} <> 'decided'`))
    .returning({ id: dsaNotices.id });
  return rows.length > 0;
}

export async function insertStatement(
  db: DatabaseOrTransaction,
  values: Omit<typeof dsaStatementsOfReasons.$inferInsert, 'id' | 'createdAt'>,
): Promise<StatementRecord> {
  const [row] = await db.insert(dsaStatementsOfReasons).values(values).returning();
  return row;
}

export async function findStatementByReference(
  reference: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<StatementRecord | null> {
  const [row] = await db
    .select()
    .from(dsaStatementsOfReasons)
    .where(eq(dsaStatementsOfReasons.reference, reference))
    .limit(1);
  return row ?? null;
}

export async function findStatementById(
  id: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<StatementRecord | null> {
  const [row] = await db
    .select()
    .from(dsaStatementsOfReasons)
    .where(eq(dsaStatementsOfReasons.id, id))
    .limit(1);
  return row ?? null;
}

export async function findNotifierStatement(
  noticeId: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<StatementRecord | null> {
  const [row] = await db
    .select()
    .from(dsaStatementsOfReasons)
    .where(
      and(
        eq(dsaStatementsOfReasons.noticeId, noticeId),
        eq(dsaStatementsOfReasons.recipientKind, 'notifier'),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listStatementsForRecipient(
  oxyUserId: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<StatementRecord[]> {
  return db
    .select()
    .from(dsaStatementsOfReasons)
    .where(eq(dsaStatementsOfReasons.recipientOxyUserId, oxyUserId))
    .orderBy(desc(dsaStatementsOfReasons.createdAt));
}

export async function insertComplaint(
  db: DatabaseOrTransaction,
  values: Omit<typeof dsaComplaints.$inferInsert, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<DsaComplaintRecord> {
  const [row] = await db.insert(dsaComplaints).values(values).returning(ALL_COMPLAINT_COLUMNS);
  return row;
}

export async function findComplaintById(
  id: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<DsaComplaintRecord | null> {
  const [row] = await db
    .select(ALL_COMPLAINT_COLUMNS)
    .from(dsaComplaints)
    .where(eq(dsaComplaints.id, id))
    .limit(1);
  return row ?? null;
}

export async function listComplaints(
  filter: { status?: 'received' | 'decided'; limit: number },
  db: DatabaseOrTransaction = getDb(),
): Promise<DsaComplaintRecord[]> {
  return db
    .select(ALL_COMPLAINT_COLUMNS)
    .from(dsaComplaints)
    .where(filter.status ? eq(dsaComplaints.status, filter.status) : undefined)
    .orderBy(asc(dsaComplaints.createdAt))
    .limit(filter.limit);
}

export async function decideComplaint(
  db: DatabaseOrTransaction,
  id: string,
  values: { outcome: 'upheld' | 'reversed'; outcomeReason: string; operatorOxyUserId: string },
  at: Date,
): Promise<boolean> {
  const rows = await db
    .update(dsaComplaints)
    .set({
      status: 'decided',
      outcome: values.outcome,
      outcomeReason: values.outcomeReason,
      decidedAt: at,
      decidedByOxyUserId: values.operatorOxyUserId,
      updatedAt: at,
    })
    .where(and(eq(dsaComplaints.id, id), eq(dsaComplaints.status, 'received')))
    .returning({ id: dsaComplaints.id });
  return rows.length > 0;
}

/* ── trusted flaggers ─────────────────────────────────────────────────────── */

export async function findActiveTrustedFlagger(
  kind: 'email' | 'oxy_user',
  identifier: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<TrustedFlaggerRecord | null> {
  const [row] = await db
    .select()
    .from(trustedFlaggers)
    .where(
      and(
        eq(trustedFlaggers.identifierKind, kind),
        eq(trustedFlaggers.identifier, identifier),
        isNull(trustedFlaggers.revokedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function insertTrustedFlagger(
  db: DatabaseOrTransaction,
  values: Omit<typeof trustedFlaggers.$inferInsert, 'id' | 'createdAt'>,
): Promise<TrustedFlaggerRecord> {
  const [row] = await db.insert(trustedFlaggers).values(values).returning();
  return row;
}

export async function revokeTrustedFlagger(
  id: string,
  at: Date,
  db: DatabaseOrTransaction = getDb(),
): Promise<boolean> {
  const rows = await db
    .update(trustedFlaggers)
    .set({ revokedAt: at })
    .where(and(eq(trustedFlaggers.id, id), isNull(trustedFlaggers.revokedAt)))
    .returning({ id: trustedFlaggers.id });
  return rows.length > 0;
}

export async function listTrustedFlaggers(
  db: DatabaseOrTransaction = getDb(),
): Promise<TrustedFlaggerRecord[]> {
  return db.select().from(trustedFlaggers).orderBy(desc(trustedFlaggers.awardedAt));
}

export type { AbuseReportedType };
