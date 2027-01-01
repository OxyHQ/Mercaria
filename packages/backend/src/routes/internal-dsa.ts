/**
 * `/internal/dsa/*` — the operator desk for notices, statements of reasons,
 * complaints and trusted flaggers (DSA Art. 16, 17, 20, 22). On `catalog.operate`,
 * the key moderation surfaces already share; no new application role.
 */

import { Router } from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { requireCatalogOperator } from '../middleware/operator-authz.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import {
  addTrustedFlaggerSchema,
  decideDsaComplaintSchema,
  decideDsaNoticeSchema,
  dsaComplaintQueueQuerySchema,
  dsaQueueQuerySchema,
  logEmailComplaintSchema,
} from '../middleware/dsa-notice-schemas.js';
import {
  addTrustedFlaggerHandler,
  decideComplaintHandler,
  decideNoticeHandler,
  listComplaintsHandler,
  listNoticesHandler,
  listTrustedFlaggersHandler,
  logEmailComplaintHandler,
  revokeTrustedFlaggerHandler,
  startReviewHandler,
} from '../controllers/dsa-notices.controller.js';

const router = Router();

router.use(authenticateToken);
router.use(requireCatalogOperator);

router.get('/notices', validateQuery(dsaQueueQuerySchema), listNoticesHandler);
router.post('/notices/:id/review', startReviewHandler);
router.post('/notices/:id/decision', validateBody(decideDsaNoticeSchema), decideNoticeHandler);
router.get('/complaints', validateQuery(dsaComplaintQueueQuerySchema), listComplaintsHandler);
router.post('/complaints', validateBody(logEmailComplaintSchema), logEmailComplaintHandler);
router.post(
  '/complaints/:id/decision',
  validateBody(decideDsaComplaintSchema),
  decideComplaintHandler,
);
router.get('/trusted-flaggers', listTrustedFlaggersHandler);
router.post('/trusted-flaggers', validateBody(addTrustedFlaggerSchema), addTrustedFlaggerHandler);
router.delete('/trusted-flaggers/:id', revokeTrustedFlaggerHandler);

export default router;
