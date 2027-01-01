/**
 * `/internal/compliance/*` — the operator desk for trader verification and
 * illegal-product notices (DSA Art. 30 and 32).
 *
 * On `catalog.operate`, the key a surface that decides what may be sold to
 * consumers already shares (`docs/agent-rules/auth-identity.md`); no new
 * application role. Every write records `operatorId(req)` on an append-only row.
 */

import { Router } from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { requireCatalogOperator } from '../middleware/operator-authz.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import {
  declareSellerTypeSchema,
  illegalProductNoticeSchema,
  traderDetailSchema,
  traderListQuerySchema,
  traderVerificationSchema,
} from '../middleware/seller-compliance-schemas.js';
import {
  getTraderHandler,
  listTradersHandler,
  listingBuyersHandler,
  operatorDeclareSellerTypeHandler,
  publishIllegalNoticeHandler,
  reinstateTraderHandler,
  requestCorrectionHandler,
  suspendLapsedHandler,
  suspendTraderHandler,
  verifyTraderHandler,
} from '../controllers/seller-compliance.controller.js';

const router = Router();

router.use(authenticateToken);
router.use(requireCatalogOperator);

router.get('/traders', validateQuery(traderListQuerySchema), listTradersHandler);
// Registered BEFORE `/traders/:id/...` so "suspend-lapsed" is not read as an id.
router.post('/traders/suspend-lapsed', suspendLapsedHandler);
router.get('/traders/:id', getTraderHandler);
router.post(
  '/traders/:id/verification',
  validateBody(traderVerificationSchema),
  verifyTraderHandler,
);
router.post('/traders/:id/correction', validateBody(traderDetailSchema), requestCorrectionHandler);
router.post('/traders/:id/suspend', validateBody(traderDetailSchema), suspendTraderHandler);
router.post('/traders/:id/reinstate', validateBody(traderDetailSchema), reinstateTraderHandler);
router.post(
  '/sellers/:oxyUserId/declaration',
  validateBody(declareSellerTypeSchema),
  operatorDeclareSellerTypeHandler,
);
router.get('/listings/:listingId/buyers', listingBuyersHandler);
router.post(
  '/illegal-product-notices',
  validateBody(illegalProductNoticeSchema),
  publishIllegalNoticeHandler,
);

export default router;
