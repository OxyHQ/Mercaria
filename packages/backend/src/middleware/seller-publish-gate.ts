/**
 * The HTTP edge of the trader / private-seller gate on NEW publication.
 *
 * A person creating a listing directly, or publishing a draft, must have declared
 * whether they are a trader or a private seller, and a declared trader must be
 * verified (DSA Art. 30). The decision is `evaluatePublishGate`; this only turns
 * a refusal into a 409 the client localizes from `details.reason` (the sentence
 * is the English fallback).
 *
 * At the edge rather than in `createP2PListing` / `publishSellerDraft`, so the
 * services keep their contracts for connectors, the seed and every other caller.
 */

import type { NextFunction, Request, Response } from 'express';
import { getRequiredOxyUserId } from '@oxy.so/core/server';
import {
  evaluatePublishGate,
  type PublishGateRefusal,
} from '../services/seller-compliance/trader-gate.js';
import { log } from '../lib/logger.js';
import { ErrorCodes, sendError } from '../utils/api-response.js';

const MESSAGES: Readonly<Record<PublishGateRefusal, string>> = {
  seller_type_declaration_required:
    'Tell us whether you are a trader or a private seller before you list an item.',
  seller_type_reprompt_required:
    'Your selling activity suggests you may be a trader. Please confirm whether you are a trader or a private seller.',
  trader_verification_required:
    'Traders must complete verification before offering items to consumers.',
  trader_suspended: 'Your ability to sell to consumers is suspended. Contact legal@oxy.so.',
  dac7_information_required:
    'We need your tax information before you can sell again. Add it in your seller settings.',
};

export async function requireMayPublish(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const outcome = await evaluatePublishGate(getRequiredOxyUserId(req));
    if (outcome.allowed) {
      next();
      return;
    }
    const blockedBy = outcome.reason as PublishGateRefusal;
    sendError(res, ErrorCodes.CONFLICT, MESSAGES[blockedBy], 409, {
      reason: 'seller_publish_blocked',
      blockedBy,
    });
  } catch (err) {
    log.general.error({ err }, 'Publish gate failed');
    sendError(res, ErrorCodes.INTERNAL_ERROR, 'Failed to check your seller status', 500);
  }
}
