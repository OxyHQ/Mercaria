/**
 * Seller legal type, trader profiles and the operator desk that verifies them
 * (DSA Art. 30-32). Two audiences in one file, because they share the DTOs:
 *
 *  - the SELLER's own handlers, mounted under `/seller/compliance`, act only on the
 *    caller's own account (`getRequiredOxyUserId`) or on a listing they own;
 *  - the OPERATOR's handlers, mounted under `/internal/compliance` behind
 *    `requireCatalogOperator`, record the actor with `operatorId(req)`.
 *
 * An operator response names the fields it returns; `idDocumentRef` is returned
 * to the trader and to an operator, and never to a buyer.
 */

import type { Request, Response } from 'express';
import { getRequiredOxyUserId } from '@oxy.so/core/server';
import type {
  DeclareSellerTypeInput,
  ListingTraderSafetyDTO,
  ListingTraderSafetyInput,
  TraderProfileInput,
  TraderVerificationMethod,
  TraderVerificationResult,
  TraderVerificationStatus,
} from '@mercaria/shared-types';
import { operatorId } from '../middleware/operator-authz.js';
import { log } from '../lib/logger.js';
import { respondWithError, notFound } from '../lib/errors/error-codes.js';
import { sendSuccess } from '../utils/api-response.js';
import { routeParam } from '../utils/request.js';
import { getDb } from '../db/postgres.js';
import {
  declareSellerType,
  declareSellerTypeAsOperator,
  getDeclarationHistory,
  getSellerComplianceStatus,
} from '../services/seller-compliance/declaration.service.js';
import {
  recordTraderVerification,
  reinstateTrader,
  requestTraderCorrection,
  saveTraderProfile,
  submitTraderProfile,
  suspendLapsedCorrections,
  suspendTrader,
  toTraderProfileDTO,
} from '../services/seller-compliance/trader-profile.service.js';
import {
  findBuyersForIllegalListing,
  listPublicIllegalProductNotices,
  publishIllegalProductNotice,
} from '../services/seller-compliance/illegal-product-notice.service.js';
import {
  findLapsedCorrections,
  findListingTraderSafety,
  findTraderProfileById,
  listTraderProfiles,
  listVerificationEvents,
  upsertListingTraderSafety,
} from '../db/sellerCompliance/sellerComplianceRepository.js';
import { findSellerProfile } from '../db/buyers/sellerProfileRepository.js';
import { loadOwnedListing } from './seller-listings.controller.js';
import { evaluatePublishGate } from '../services/seller-compliance/trader-gate.js';
import { toPublicSafety } from '../services/seller-compliance/public-identity.js';

/* ── the seller's own ─────────────────────────────────────────────────────── */

/** GET /seller/compliance — declaration, re-prompt flag, trader profile, and whether they may publish. */
export async function getMyComplianceHandler(req: Request, res: Response): Promise<void> {
  try {
    const oxyUserId = getRequiredOxyUserId(req);
    const [status, gate] = await Promise.all([
      getSellerComplianceStatus(oxyUserId),
      evaluatePublishGate(oxyUserId),
    ]);
    sendSuccess(res, {
      ...status,
      mayPublish: gate.allowed,
      ...(gate.allowed ? {} : { blockedBy: gate.reason }),
    });
  } catch (err) {
    log.general.error({ err }, 'Failed to load seller compliance');
    respondWithError(res, err, 'Failed to load your seller information');
  }
}

/** POST /seller/compliance/declaration */
export async function declareMySellerTypeHandler(req: Request, res: Response): Promise<void> {
  try {
    const oxyUserId = getRequiredOxyUserId(req);
    const body = req.body as DeclareSellerTypeInput;
    const profile = await findSellerProfile(oxyUserId);
    const source =
      profile?.legalType == null
        ? 'first_listing'
        : profile.repromptRequiredAt !== null
          ? 'reprompt'
          : 'settings';
    sendSuccess(res, await declareSellerType(oxyUserId, body, source), 201);
  } catch (err) {
    log.general.error({ err }, 'Failed to record seller type declaration');
    respondWithError(res, err, 'Failed to save your declaration');
  }
}

/** GET /seller/compliance/declarations — the seller's own audit log. */
export async function listMyDeclarationsHandler(req: Request, res: Response): Promise<void> {
  try {
    sendSuccess(res, await getDeclarationHistory(getRequiredOxyUserId(req)));
  } catch (err) {
    respondWithError(res, err, 'Failed to load your declarations');
  }
}

/** PUT /seller/compliance/trader */
export async function saveMyTraderProfileHandler(req: Request, res: Response): Promise<void> {
  try {
    const oxyUserId = getRequiredOxyUserId(req);
    sendSuccess(
      res,
      await saveTraderProfile('user', oxyUserId, req.body as TraderProfileInput, oxyUserId),
    );
  } catch (err) {
    log.general.error({ err }, 'Failed to save trader profile');
    respondWithError(res, err, 'Failed to save your trader information');
  }
}

/** POST /seller/compliance/trader/submit */
export async function submitMyTraderProfileHandler(req: Request, res: Response): Promise<void> {
  try {
    const oxyUserId = getRequiredOxyUserId(req);
    sendSuccess(res, await submitTraderProfile('user', oxyUserId, oxyUserId));
  } catch (err) {
    log.general.error({ err }, 'Failed to submit trader profile');
    respondWithError(res, err, 'Failed to submit your trader information');
  }
}

/** PUT /seller/compliance/listings/:listingId/safety */
export async function saveMyListingSafetyHandler(req: Request, res: Response): Promise<void> {
  try {
    const oxyUserId = getRequiredOxyUserId(req);
    const listing = await loadOwnedListing(routeParam(req, 'listingId'), oxyUserId);
    const body = req.body as ListingTraderSafetyInput;
    const row = await upsertListingTraderSafety(getDb(), listing.id, {
      manufacturerName: body.manufacturerName,
      manufacturerContact: body.manufacturerContact,
      euResponsiblePerson: body.euResponsiblePerson ?? null,
      warnings: body.warnings ?? null,
      safetyInformation: body.safetyInformation ?? null,
      productIdentifiers: [...body.productIdentifiers],
    });
    const dto: ListingTraderSafetyDTO = {
      listingId: row.listingId,
      ...toPublicSafety(row),
      updatedAt: row.updatedAt.toISOString(),
    };
    sendSuccess(res, dto);
  } catch (err) {
    log.general.error({ err }, 'Failed to save listing trader safety');
    respondWithError(res, err, 'Failed to save the product safety information');
  }
}

/** GET /seller/compliance/listings/:listingId/safety */
export async function getMyListingSafetyHandler(req: Request, res: Response): Promise<void> {
  try {
    const oxyUserId = getRequiredOxyUserId(req);
    const listing = await loadOwnedListing(routeParam(req, 'listingId'), oxyUserId);
    const row = await findListingTraderSafety(listing.id);
    if (!row) throw notFound('No product safety information recorded for this listing');
    sendSuccess(res, {
      listingId: row.listingId,
      ...toPublicSafety(row),
      updatedAt: row.updatedAt.toISOString(),
    } satisfies ListingTraderSafetyDTO);
  } catch (err) {
    respondWithError(res, err, 'Failed to load the product safety information');
  }
}

/* ── the operator desk ────────────────────────────────────────────────────── */

/** GET /internal/compliance/traders?status= */
export async function listTradersHandler(req: Request, res: Response): Promise<void> {
  try {
    const { status, limit } = req.query as unknown as {
      status?: TraderVerificationStatus;
      limit: number;
    };
    const rows = await listTraderProfiles({ ...(status ? { status } : {}), limit });
    sendSuccess(res, rows.map(toTraderProfileDTO));
  } catch (err) {
    respondWithError(res, err, 'Failed to list trader profiles');
  }
}

/** GET /internal/compliance/traders/:id — the profile and its whole audit trail. */
export async function getTraderHandler(req: Request, res: Response): Promise<void> {
  try {
    const row = await findTraderProfileById(routeParam(req, 'id'));
    if (!row) throw notFound('No such trader profile');
    const events = await listVerificationEvents(row.id);
    sendSuccess(res, {
      profile: toTraderProfileDTO(row),
      events: events.map((event) => ({
        kind: event.kind,
        actorKind: event.actorKind,
        ...(event.actorOxyUserId ? { actorOxyUserId: event.actorOxyUserId } : {}),
        ...(event.method ? { method: event.method } : {}),
        ...(event.result ? { result: event.result } : {}),
        ...(event.detail ? { detail: event.detail } : {}),
        at: event.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    respondWithError(res, err, 'Failed to load the trader profile');
  }
}

/** POST /internal/compliance/traders/:id/verification */
export async function verifyTraderHandler(req: Request, res: Response): Promise<void> {
  try {
    const body = req.body as {
      method: TraderVerificationMethod;
      result: TraderVerificationResult;
      detail?: string;
    };
    sendSuccess(res, await recordTraderVerification(routeParam(req, 'id'), operatorId(req), body));
  } catch (err) {
    log.general.error({ err }, 'Failed to record trader verification');
    respondWithError(res, err, 'Failed to record the verification');
  }
}

/** POST /internal/compliance/traders/:id/correction */
export async function requestCorrectionHandler(req: Request, res: Response): Promise<void> {
  try {
    const { detail } = req.body as { detail: string };
    sendSuccess(res, await requestTraderCorrection(routeParam(req, 'id'), operatorId(req), detail));
  } catch (err) {
    respondWithError(res, err, 'Failed to request the correction');
  }
}

/** POST /internal/compliance/traders/:id/suspend */
export async function suspendTraderHandler(req: Request, res: Response): Promise<void> {
  try {
    const { detail } = req.body as { detail: string };
    sendSuccess(
      res,
      await suspendTrader(
        routeParam(req, 'id'),
        { kind: 'operator', oxyUserId: operatorId(req) },
        detail,
      ),
    );
  } catch (err) {
    respondWithError(res, err, 'Failed to suspend the trader');
  }
}

/** POST /internal/compliance/traders/:id/reinstate */
export async function reinstateTraderHandler(req: Request, res: Response): Promise<void> {
  try {
    const { detail } = req.body as { detail: string };
    sendSuccess(res, await reinstateTrader(routeParam(req, 'id'), operatorId(req), detail));
  } catch (err) {
    respondWithError(res, err, 'Failed to reinstate the trader');
  }
}

/** POST /internal/compliance/traders/suspend-lapsed — suspend every lapsed correction window. */
export async function suspendLapsedHandler(_req: Request, res: Response): Promise<void> {
  try {
    const now = new Date();
    const lapsed = await findLapsedCorrections(now);
    sendSuccess(res, { suspended: await suspendLapsedCorrections(now, lapsed) });
  } catch (err) {
    respondWithError(res, err, 'Failed to suspend lapsed traders');
  }
}

/** POST /internal/compliance/sellers/:oxyUserId/declaration — an audited correction. */
export async function operatorDeclareSellerTypeHandler(req: Request, res: Response): Promise<void> {
  try {
    sendSuccess(
      res,
      await declareSellerTypeAsOperator(
        routeParam(req, 'oxyUserId'),
        operatorId(req),
        req.body as DeclareSellerTypeInput,
      ),
      201,
    );
  } catch (err) {
    respondWithError(res, err, 'Failed to record the declaration');
  }
}

/** GET /internal/compliance/listings/:listingId/buyers — buyers in the last six months. */
export async function listingBuyersHandler(req: Request, res: Response): Promise<void> {
  try {
    sendSuccess(res, await findBuyersForIllegalListing(routeParam(req, 'listingId')));
  } catch (err) {
    respondWithError(res, err, 'Failed to look up the buyers of this listing');
  }
}

/** POST /internal/compliance/illegal-product-notices */
export async function publishIllegalNoticeHandler(req: Request, res: Response): Promise<void> {
  try {
    const body = req.body as {
      listingId: string;
      reason: string;
      redress: string;
      buyersNotified: number;
    };
    sendSuccess(res, await publishIllegalProductNotice(operatorId(req), body), 201);
  } catch (err) {
    log.general.error({ err }, 'Failed to publish illegal product notice');
    respondWithError(res, err, 'Failed to publish the notice');
  }
}

/* ── public ───────────────────────────────────────────────────────────────── */

/** GET /legal/illegal-product-notices — the public six-month notices (DSA Art. 32(2)). */
export async function listPublicIllegalNoticesHandler(_req: Request, res: Response): Promise<void> {
  try {
    res.set('Cache-Control', 'public, max-age=300');
    sendSuccess(res, await listPublicIllegalProductNotices());
  } catch (err) {
    respondWithError(res, err, 'Failed to load notices');
  }
}
