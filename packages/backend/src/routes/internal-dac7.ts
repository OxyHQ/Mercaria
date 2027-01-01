/**
 * `/internal/dac7/*` — the operator desk for DAC7: rebuild the totals, open requests,
 * send reminders, stop sales once the Directive allows, and export the annual report.
 *
 * On `payments.operate`: the report is built from what sellers were paid and what was
 * withheld, which is the power that key already carries (`docs/agent-rules/auth-identity.md`).
 */

import { Router } from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { requirePaymentOperator } from '../middleware/operator-authz.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import { dac7ActionBodySchema, dac7RequestsQuerySchema } from '../middleware/dac7-schemas.js';
import {
  actionHandler,
  annualReportHandler,
  listRequestsHandler,
  openRequestsHandler,
  rebuildYearHandler,
  remindHandler,
} from '../controllers/dac7.controller.js';

const router = Router();

router.use(authenticateToken);
router.use(requirePaymentOperator);

router.post('/rollup/:year', rebuildYearHandler);
router.get('/requests', validateQuery(dac7RequestsQuerySchema), listRequestsHandler);
router.post('/requests/open/:year', openRequestsHandler);
router.post('/requests/remind', remindHandler);
router.post('/requests/action', validateBody(dac7ActionBodySchema), actionHandler);
router.get('/reports/:year', annualReportHandler);

export default router;
