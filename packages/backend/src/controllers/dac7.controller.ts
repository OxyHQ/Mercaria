/**
 * DAC7: the seller's own information and summary, a store's, and the operator desk
 * that runs the collection workflow and exports the annual report (Directive
 * 2021/514). See `docs/dac7.md`.
 *
 * Seller and store reads are MASKED; only `getAnnualReportHandler` returns an
 * identifier in full, and it audits the read (`buildAnnualReport`).
 */

import type { Request, Response } from 'express';
import { getRequiredOxyUserId } from '@oxy.so/core/server';
import type { Dac7OwnerType, Dac7TaxProfileInput } from '@mercaria/shared-types';
import { operatorId } from '../middleware/operator-authz.js';
import { respondWithError, notFound, validationError } from '../lib/errors/error-codes.js';
import { log } from '../lib/logger.js';
import { sendSuccess } from '../utils/api-response.js';
import { routeParam } from '../utils/request.js';
import { getDac7Status } from '../services/dac7/status.service.js';
import { saveTaxProfile } from '../services/dac7/profile.service.js';
import { rebuildYear } from '../services/dac7/rollup.service.js';
import {
  applyOverdueActions,
  openRequestsForYear,
  sendDueReminders,
} from '../services/dac7/collection.service.js';
import { toRequestDTO } from '../services/dac7/status.service.js';
import {
  buildAnnualReport,
  buildSellerYear,
  reportToCsv,
} from '../services/dac7/report.service.js';
import { listRequests } from '../db/dac7/dac7Repository.js';

function storeId(req: Request): string {
  const store = req.store;
  if (!store) throw notFound('Store not loaded');
  return store.id;
}

function yearParam(req: Request): number {
  const year = Number(routeParam(req, 'year'));
  if (!Number.isInteger(year) || year < 2023 || year > 2100) throw validationError('Invalid year');
  return year;
}

/* ── a seller, and a store ────────────────────────────────────────────────── */

const ownerOf = (req: Request, kind: Dac7OwnerType): string =>
  kind === 'store' ? storeId(req) : getRequiredOxyUserId(req);

export function makeSellerHandlers(kind: Dac7OwnerType) {
  return {
    async status(req: Request, res: Response): Promise<void> {
      try {
        res.set('Cache-Control', 'no-store');
        sendSuccess(res, await getDac7Status(kind, ownerOf(req, kind)));
      } catch (err) {
        respondWithError(res, err, 'Failed to load your tax information');
      }
    },
    async saveProfile(req: Request, res: Response): Promise<void> {
      try {
        sendSuccess(
          res,
          await saveTaxProfile(kind, ownerOf(req, kind), req.body as Dac7TaxProfileInput),
        );
      } catch (err) {
        // The body carries a TIN and an account identifier: log the error, never the request.
        log.general.error({ err }, 'Failed to save DAC7 tax profile');
        respondWithError(res, err, 'Failed to save your tax information');
      }
    },
    async year(req: Request, res: Response): Promise<void> {
      try {
        res.set('Cache-Control', 'no-store');
        sendSuccess(res, await buildSellerYear(kind, ownerOf(req, kind), yearParam(req)));
      } catch (err) {
        respondWithError(res, err, 'Failed to load your yearly summary');
      }
    },
  };
}

/* ── the operator desk ────────────────────────────────────────────────────── */

/** POST /internal/dac7/rollup/:year — rebuild the year's quarterly totals. */
export async function rebuildYearHandler(req: Request, res: Response): Promise<void> {
  try {
    sendSuccess(res, await rebuildYear(yearParam(req)));
  } catch (err) {
    log.general.error({ err }, 'DAC7 rollup failed');
    respondWithError(res, err, 'Failed to rebuild the yearly totals');
  }
}

/** POST /internal/dac7/requests/open/:year */
export async function openRequestsHandler(req: Request, res: Response): Promise<void> {
  try {
    sendSuccess(res, await openRequestsForYear(yearParam(req)));
  } catch (err) {
    respondWithError(res, err, 'Failed to open the requests');
  }
}

/** POST /internal/dac7/requests/remind */
export async function remindHandler(_req: Request, res: Response): Promise<void> {
  try {
    sendSuccess(res, await sendDueReminders());
  } catch (err) {
    respondWithError(res, err, 'Failed to send the reminders');
  }
}

/** POST /internal/dac7/requests/action — stop new sales for every seller now permitted. */
export async function actionHandler(req: Request, res: Response): Promise<void> {
  try {
    const { action } = req.body as { action: 'restrict_sales' | 'close' };
    sendSuccess(res, await applyOverdueActions(operatorId(req), action));
  } catch (err) {
    respondWithError(res, err, 'Failed to apply the actions');
  }
}

/** GET /internal/dac7/requests */
export async function listRequestsHandler(req: Request, res: Response): Promise<void> {
  try {
    const { status, year } = req.query as unknown as {
      status?: 'requested' | 'provided' | 'actioned';
      year?: number;
    };
    const rows = await listRequests({ ...(status ? { status } : {}), ...(year ? { year } : {}) });
    sendSuccess(
      res,
      rows.map((row) => ({ ownerType: row.ownerType, ownerId: row.ownerId, ...toRequestDTO(row) })),
    );
  } catch (err) {
    respondWithError(res, err, 'Failed to list the requests');
  }
}

/** GET /internal/dac7/reports/:year — JSON, or CSV with `?format=csv`. Unmasked; audited. */
export async function annualReportHandler(req: Request, res: Response): Promise<void> {
  try {
    const year = yearParam(req);
    const rows = await buildAnnualReport(year, operatorId(req));
    res.set('Cache-Control', 'no-store');
    if (req.query.format === 'csv') {
      res
        .status(200)
        .type('text/csv')
        .set('Content-Disposition', `attachment; filename="dac7-${year}.csv"`)
        .send(reportToCsv(rows));
      return;
    }
    sendSuccess(res, rows);
  } catch (err) {
    log.general.error({ err }, 'DAC7 report failed');
    respondWithError(res, err, 'Failed to build the annual report');
  }
}
