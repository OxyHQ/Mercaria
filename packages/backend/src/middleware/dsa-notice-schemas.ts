/** Request bodies for notice and action, statements of reasons and complaints (DSA Art. 16, 17, 20). */

import { z } from 'zod';
import {
  ABUSE_REPORTED_TYPES,
  DSA_COMPLAINT_OUTCOMES,
  DSA_DECISIONS,
  DSA_NOTICE_REASON_KINDS,
  DSA_NOTICE_STATUSES,
  DSA_COMPLAINT_STATUSES,
  DSA_STATEMENT_GROUNDS,
  TRUSTED_FLAGGER_IDENTIFIER_KINDS,
} from '@mercaria/shared-types';

const text = (max: number) => z.string().trim().min(1).max(max);

export const submitDsaNoticeSchema = z
  .object({
    subjectType: z.enum(ABUSE_REPORTED_TYPES as unknown as [string, ...string[]]),
    subjectId: text(128),
    exactUrl: text(2_048),
    reasonKind: z.enum(DSA_NOTICE_REASON_KINDS),
    explanation: text(5_000),
    reporterName: text(500).optional(),
    reporterEmail: z.string().trim().email().max(320).optional(),
    csam: z.boolean().optional(),
    goodFaithDeclared: z.literal(true),
  })
  .strict();

export const submitDsaComplaintSchema = z
  .object({
    reference: text(40),
    explanation: text(5_000),
    complainantEmail: z.string().trim().email().max(320).optional(),
  })
  .strict();

const decisionShape = {
  decision: z.enum(DSA_DECISIONS),
  facts: text(5_000),
  ground: z.object({ kind: z.enum(DSA_STATEMENT_GROUNDS), detail: text(5_000) }),
  automatedDetection: z.boolean().optional(),
};
export const decideDsaNoticeSchema = z.object(decisionShape).strict();

export const dsaQueueQuerySchema = z.object({
  status: z.enum(DSA_NOTICE_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const dsaComplaintQueueQuerySchema = z.object({
  status: z.enum(DSA_COMPLAINT_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const logEmailComplaintSchema = z
  .object({
    statementReference: text(40),
    complainantEmail: z.string().trim().email().max(320),
    explanation: text(5_000),
  })
  .strict();

export const decideDsaComplaintSchema = z
  .object({ outcome: z.enum(DSA_COMPLAINT_OUTCOMES), reason: text(5_000) })
  .strict();

export const addTrustedFlaggerSchema = z
  .object({
    identifierKind: z.enum(TRUSTED_FLAGGER_IDENTIFIER_KINDS),
    identifier: text(320),
    name: text(500),
  })
  .strict();
