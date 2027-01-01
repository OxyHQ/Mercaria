/**
 * Notice and action for everyone, and the operator desk that decides (DSA Art. 16,
 * 17, 20, 22). Public handlers need no account; `optionalAuth` only tells them who
 * is signed in so a notice can be matched to a trusted flagger and a complaint to
 * the person a statement was addressed to.
 */

import type { Request, Response } from 'express';
import type {
  DecideDsaNoticeInput,
  SubmitDsaComplaintInput,
  SubmitDsaNoticeInput,
} from '@mercaria/shared-types';
import { operatorId } from '../middleware/operator-authz.js';
import { respondWithError, validationError } from '../lib/errors/error-codes.js';
import { log } from '../lib/logger.js';
import { sendSuccess } from '../utils/api-response.js';
import { routeParam } from '../utils/request.js';
import {
  decideComplaintOutcome,
  decideNotice,
  getNoticeStatus,
  logEmailComplaint,
  startReview,
  submitComplaint,
  submitNotice,
  toStatementDTO,
} from '../services/dsa-notices/notice.service.js';
import { isReference } from '../services/dsa-notices/references.js';
import {
  findNoticeById,
  insertTrustedFlagger,
  listComplaints,
  listNotices,
  listStatementsForRecipient,
  listTrustedFlaggers,
  revokeTrustedFlagger,
} from '../db/dsaNotices/dsaNoticeRepository.js';
import { getDb } from '../db/postgres.js';
import { notFound } from '../lib/errors/error-codes.js';

/** The signed-in person, when there is one. Never required. */
function optionalOxyUserId(req: Request): string | undefined {
  return req.userId ?? undefined;
}

/* ── public ───────────────────────────────────────────────────────────────── */

/** POST /notices */
export async function submitNoticeHandler(req: Request, res: Response): Promise<void> {
  try {
    const receipt = await submitNotice(req.body as SubmitDsaNoticeInput, {
      oxyUserId: optionalOxyUserId(req),
    });
    sendSuccess(res, receipt, 201);
  } catch (err) {
    log.general.error({ err }, 'Failed to record notice');
    respondWithError(res, err, 'Failed to submit your notice');
  }
}

/** GET /notices/:reference */
export async function getNoticeStatusHandler(req: Request, res: Response): Promise<void> {
  try {
    const reference = routeParam(req, 'reference');
    if (!isReference(reference, 'NA')) throw notFound('No such notice');
    res.set('Cache-Control', 'no-store');
    sendSuccess(res, await getNoticeStatus(reference));
  } catch (err) {
    respondWithError(res, err, 'Failed to load the notice');
  }
}

/** POST /notices/complaints */
export async function submitComplaintHandler(req: Request, res: Response): Promise<void> {
  try {
    const body = req.body as SubmitDsaComplaintInput;
    if (!isReference(body.reference, 'SR'))
      throw validationError('reference must be a statement of reasons reference');
    sendSuccess(res, await submitComplaint(body, { oxyUserId: optionalOxyUserId(req) }), 201);
  } catch (err) {
    log.general.error({ err }, 'Failed to record complaint');
    respondWithError(res, err, 'Failed to submit your complaint');
  }
}

/** GET /seller/statements — the statements of reasons addressed to the signed-in seller. */
export async function listMyStatementsHandler(req: Request, res: Response): Promise<void> {
  try {
    const oxyUserId = optionalOxyUserId(req);
    if (!oxyUserId) throw notFound('Not signed in');
    sendSuccess(res, (await listStatementsForRecipient(oxyUserId)).map(toStatementDTO));
  } catch (err) {
    respondWithError(res, err, 'Failed to load your statements of reasons');
  }
}

/* ── operator ─────────────────────────────────────────────────────────────── */

const noticeForOperator = (row: Awaited<ReturnType<typeof findNoticeById>>) =>
  row && {
    id: row.id,
    reference: row.reference,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    exactUrl: row.exactUrl,
    reasonKind: row.reasonKind,
    explanation: row.explanation,
    reporterName: row.reporterName,
    reporterEmail: row.reporterEmail,
    signedIn: row.reporterOxyUserId !== null,
    csam: row.csam,
    priority: row.priority,
    status: row.status,
    receivedAt: row.createdAt.toISOString(),
    ...(row.decidedAt ? { decidedAt: row.decidedAt.toISOString() } : {}),
  };

/** GET /internal/dsa/notices — trusted flaggers first, then oldest. */
export async function listNoticesHandler(req: Request, res: Response): Promise<void> {
  try {
    const { status, limit } = req.query as unknown as {
      status?: 'received' | 'under_review' | 'decided';
      limit: number;
    };
    const rows = await listNotices({ ...(status ? { status } : {}), limit });
    sendSuccess(
      res,
      rows.map((row) => noticeForOperator(row)),
    );
  } catch (err) {
    respondWithError(res, err, 'Failed to list notices');
  }
}

/** POST /internal/dsa/notices/:id/review — claim a notice. */
export async function startReviewHandler(req: Request, res: Response): Promise<void> {
  try {
    const id = routeParam(req, 'id');
    const row = await findNoticeById(id);
    if (!row) throw notFound('No such notice');
    await startReview(id);
    sendSuccess(res, noticeForOperator(await findNoticeById(id)));
  } catch (err) {
    respondWithError(res, err, 'Failed to start the review');
  }
}

/** POST /internal/dsa/notices/:id/decision */
export async function decideNoticeHandler(req: Request, res: Response): Promise<void> {
  try {
    sendSuccess(
      res,
      await decideNotice(routeParam(req, 'id'), operatorId(req), req.body as DecideDsaNoticeInput),
      201,
    );
  } catch (err) {
    log.general.error({ err }, 'Failed to decide notice');
    respondWithError(res, err, 'Failed to record the decision');
  }
}

/** GET /internal/dsa/complaints */
export async function listComplaintsHandler(req: Request, res: Response): Promise<void> {
  try {
    const { status, limit } = req.query as unknown as {
      status?: 'received' | 'decided';
      limit: number;
    };
    const rows = await listComplaints({ ...(status ? { status } : {}), limit });
    sendSuccess(
      res,
      rows.map((row) => ({
        id: row.id,
        reference: row.reference,
        statementId: row.statementId,
        channel: row.channel,
        complainantEmail: row.complainantEmail,
        signedIn: row.complainantOxyUserId !== null,
        explanation: row.explanation,
        status: row.status,
        ...(row.outcome ? { outcome: row.outcome } : {}),
        receivedAt: row.createdAt.toISOString(),
      })),
    );
  } catch (err) {
    respondWithError(res, err, 'Failed to list complaints');
  }
}

/** POST /internal/dsa/complaints — log a complaint that came by email to legal@oxy.so. */
export async function logEmailComplaintHandler(req: Request, res: Response): Promise<void> {
  try {
    sendSuccess(
      res,
      await logEmailComplaint(
        operatorId(req),
        req.body as { statementReference: string; complainantEmail: string; explanation: string },
      ),
      201,
    );
  } catch (err) {
    respondWithError(res, err, 'Failed to log the complaint');
  }
}

/** POST /internal/dsa/complaints/:id/decision */
export async function decideComplaintHandler(req: Request, res: Response): Promise<void> {
  try {
    const row = await decideComplaintOutcome(
      routeParam(req, 'id'),
      operatorId(req),
      req.body as { outcome: 'upheld' | 'reversed'; reason: string },
    );
    sendSuccess(res, { reference: row.reference, status: row.status, outcome: row.outcome });
  } catch (err) {
    log.general.error({ err }, 'Failed to decide complaint');
    respondWithError(res, err, 'Failed to decide the complaint');
  }
}

/** GET /internal/dsa/trusted-flaggers */
export async function listTrustedFlaggersHandler(_req: Request, res: Response): Promise<void> {
  try {
    sendSuccess(res, await listTrustedFlaggers());
  } catch (err) {
    respondWithError(res, err, 'Failed to list trusted flaggers');
  }
}

/** POST /internal/dsa/trusted-flaggers */
export async function addTrustedFlaggerHandler(req: Request, res: Response): Promise<void> {
  try {
    const body = req.body as {
      identifierKind: 'email' | 'oxy_user';
      identifier: string;
      name: string;
    };
    sendSuccess(
      res,
      await insertTrustedFlagger(getDb(), {
        identifierKind: body.identifierKind,
        identifier:
          body.identifierKind === 'email'
            ? body.identifier.trim().toLowerCase()
            : body.identifier.trim(),
        name: body.name,
        awardedByOxyUserId: operatorId(req),
        awardedAt: new Date(),
      }),
      201,
    );
  } catch (err) {
    respondWithError(res, err, 'Failed to award trusted flagger status');
  }
}

/** DELETE /internal/dsa/trusted-flaggers/:id */
export async function revokeTrustedFlaggerHandler(req: Request, res: Response): Promise<void> {
  try {
    const revoked = await revokeTrustedFlagger(routeParam(req, 'id'), new Date());
    if (!revoked) throw notFound('No active trusted flagger with that id');
    sendSuccess(res, { revoked: true });
  } catch (err) {
    respondWithError(res, err, 'Failed to revoke trusted flagger status');
  }
}
