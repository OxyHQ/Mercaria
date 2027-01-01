/**
 * Trader profiles and DSA Article 30 verification.
 *
 * A trader submits who they are; Mercaria records HOW and WHEN it was checked and
 * what it concluded, and can ask for a correction or suspend consumer sales. Every
 * step appends a `trader_verification_events` row in the same transaction.
 *
 * ## What "verified" requires
 *
 * An operator (or an automated check) recording a `reliable` result by a named
 * method. The database CHECK `trader_profiles_verified_reliable_check` says the
 * same, so an unreliable result cannot produce `verified` by a bug here.
 *
 * ## Editing after verification
 *
 * A change to any identity field returns a `verified` trader to `pending`: the
 * information Mercaria verified is no longer the information on file. The seller
 * keeps selling existing listings (the gate only refuses NEW publication and a
 * `suspended` trader), but cannot publish new ones until re-verified.
 *
 * ## Retention (Art. 30(5))
 *
 * `endTraderRelationship` stamps `relationship_ended_at` and `retain_until` (six
 * months on). Nothing deletes the row; a deletion is a separate audited operator
 * action after `retain_until`.
 */

import type {
  TraderAddress,
  TraderOwnerType,
  TraderProfileDTO,
  TraderProfileInput,
  TraderRegister,
  TraderVerificationMethod,
  TraderVerificationResult,
} from '@mercaria/shared-types';
import {
  TRADER_CORRECTION_WINDOW_DAYS,
  TRADER_RETENTION_MONTHS_AFTER_RELATIONSHIP,
} from '@mercaria/shared-types';
import { getDb } from '../../db/postgres.js';
import {
  appendVerificationEvent,
  findTraderProfile,
  findTraderProfileById,
  setTraderStatus,
  upsertTraderProfile,
  type TraderProfileRecord,
} from '../../db/sellerCompliance/sellerComplianceRepository.js';
import { conflict, notFound, validationError } from '../../lib/errors/error-codes.js';

export function addMonths(date: Date, months: number): Date {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

function recordAddress(row: TraderProfileRecord): TraderAddress {
  return {
    line1: row.addressLine1,
    ...(row.addressLine2 ? { line2: row.addressLine2 } : {}),
    city: row.addressCity,
    ...(row.addressRegion ? { region: row.addressRegion } : {}),
    postalCode: row.addressPostalCode,
    country: row.addressCountry,
  };
}

export function recordRegister(
  row: Pick<TraderProfileRecord, 'noRegisterDeclared' | 'registerName' | 'registerNumber'>,
): TraderRegister {
  return row.noRegisterDeclared || row.registerName === null || row.registerNumber === null
    ? { none: true }
    : { none: false, name: row.registerName, number: row.registerNumber };
}

/** What is still missing before a profile can be submitted for verification. */
export function missingTraderFields(row: TraderProfileRecord): string[] {
  const missing: string[] = [];
  if (row.productComplianceCertifiedAt === null) missing.push('productComplianceCertified');
  if (!row.noRegisterDeclared && (row.registerName === null || row.registerNumber === null)) {
    missing.push('register');
  }
  return missing;
}

export function toTraderProfileDTO(row: TraderProfileRecord): TraderProfileDTO {
  return {
    ownerType: row.ownerType,
    ownerId: row.ownerId,
    status: row.status,
    legalName: row.legalName,
    ...(row.tradeName ? { tradeName: row.tradeName } : {}),
    address: recordAddress(row),
    phone: row.phone,
    email: row.email,
    idDocumentRef: row.idDocumentRef,
    register: recordRegister(row),
    ...(row.productComplianceCertifiedAt
      ? { productComplianceCertifiedAt: row.productComplianceCertifiedAt.toISOString() }
      : {}),
    ...(row.verificationMethod && row.verificationResult && row.verifiedAt
      ? {
          verification: {
            method: row.verificationMethod,
            result: row.verificationResult,
            verifiedAt: row.verifiedAt.toISOString(),
          },
        }
      : {}),
    ...(row.correctionDueAt ? { correctionDueAt: row.correctionDueAt.toISOString() } : {}),
    missing: missingTraderFields(row),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getTraderProfileView(
  ownerType: TraderOwnerType,
  ownerId: string,
): Promise<TraderProfileDTO | null> {
  const row = await findTraderProfile(ownerType, ownerId);
  return row ? toTraderProfileDTO(row) : null;
}

function validateInput(input: TraderProfileInput): void {
  if (input.address.country.length !== 2) {
    throw validationError('address.country must be an ISO 3166-1 alpha-2 code');
  }
  if ('name' in input.register && (!input.register.name.trim() || !input.register.number.trim())) {
    throw validationError('A trade register needs both its name and the registration number');
  }
}

/**
 * Save the trader's profile (the seller-editable columns only). Creates a `draft`
 * on first save, and puts a `verified` or `suspended`-free profile back to
 * `pending` when an identity field changed.
 */
export async function saveTraderProfile(
  ownerType: TraderOwnerType,
  ownerId: string,
  input: TraderProfileInput,
  actorOxyUserId: string,
): Promise<TraderProfileDTO> {
  validateInput(input);
  const now = new Date();
  const row = await getDb().transaction(async (tx) => {
    const existing = await findTraderProfile(ownerType, ownerId, tx);
    const saved = await upsertTraderProfile(tx, ownerType, ownerId, {
      legalName: input.legalName.trim(),
      tradeName: input.tradeName?.trim() || null,
      addressLine1: input.address.line1.trim(),
      addressLine2: input.address.line2?.trim() || null,
      addressCity: input.address.city.trim(),
      addressRegion: input.address.region?.trim() || null,
      addressPostalCode: input.address.postalCode.trim(),
      addressCountry: input.address.country.toUpperCase(),
      phone: input.phone.trim(),
      email: input.email.trim(),
      idDocumentRef: input.idDocumentRef.trim(),
      registerName: 'name' in input.register ? input.register.name.trim() : null,
      registerNumber: 'name' in input.register ? input.register.number.trim() : null,
      noRegisterDeclared: !('name' in input.register),
      productComplianceCertifiedAt: input.productComplianceCertified
        ? (existing?.productComplianceCertifiedAt ?? now)
        : null,
    });
    if (existing?.status === 'verified' && identityChanged(existing, saved)) {
      const back = await setTraderStatus(tx, saved.id, {
        status: 'pending',
        verificationMethod: null,
        verificationResult: null,
        verifiedAt: null,
      });
      await appendVerificationEvent(tx, {
        traderProfileId: saved.id,
        kind: 'corrected',
        actorKind: 'seller',
        actorOxyUserId,
        detail: 'Identity information changed after verification; re-verification required.',
      });
      return back;
    }
    return saved;
  });
  return toTraderProfileDTO(row);
}

function identityChanged(before: TraderProfileRecord, after: TraderProfileRecord): boolean {
  const keys = [
    'legalName',
    'tradeName',
    'addressLine1',
    'addressLine2',
    'addressCity',
    'addressRegion',
    'addressPostalCode',
    'addressCountry',
    'phone',
    'email',
    'idDocumentRef',
    'registerName',
    'registerNumber',
    'noRegisterDeclared',
  ] as const;
  return keys.some((key) => before[key] !== after[key]);
}

/** Submit a saved profile for verification. Refuses an incomplete one. */
export async function submitTraderProfile(
  ownerType: TraderOwnerType,
  ownerId: string,
  actorOxyUserId: string,
): Promise<TraderProfileDTO> {
  const row = await getDb().transaction(async (tx) => {
    const existing = await findTraderProfile(ownerType, ownerId, tx);
    if (!existing) throw notFound('No trader profile to submit');
    const missing = missingTraderFields(existing);
    if (missing.length > 0) {
      throw validationError(`The trader profile is incomplete: ${missing.join(', ')}`);
    }
    if (existing.status === 'pending' || existing.status === 'verified') return existing;
    if (existing.status === 'suspended') {
      throw conflict('A suspended trader profile can only be reinstated by Mercaria');
    }
    const next = await setTraderStatus(tx, existing.id, {
      status: 'pending',
      correctionDueAt: null,
    });
    await appendVerificationEvent(tx, {
      traderProfileId: existing.id,
      kind: existing.status === 'correction_requested' ? 'corrected' : 'submitted',
      actorKind: 'seller',
      actorOxyUserId,
    });
    return next;
  });
  return toTraderProfileDTO(row);
}

/** Operator: record a verification result. Only `reliable` makes a trader `verified`. */
export async function recordTraderVerification(
  traderProfileId: string,
  operatorOxyUserId: string,
  input: { method: TraderVerificationMethod; result: TraderVerificationResult; detail?: string },
): Promise<TraderProfileDTO> {
  const now = new Date();
  const row = await getDb().transaction(async (tx) => {
    const existing = await findTraderProfileById(traderProfileId, tx);
    if (!existing) throw notFound('No such trader profile');
    if (existing.status === 'suspended') {
      throw conflict('Reinstate the trader before recording a new verification');
    }
    if (missingTraderFields(existing).length > 0) {
      throw conflict('The trader profile is incomplete and cannot be verified');
    }
    const reliable = input.result === 'reliable';
    const next = await setTraderStatus(
      tx,
      existing.id,
      reliable
        ? {
            status: 'verified',
            verificationMethod: input.method,
            verificationResult: 'reliable',
            verifiedAt: now,
            correctionDueAt: null,
          }
        : {
            // Unreliable or inconclusive: ask for a correction, with a deadline.
            status: 'correction_requested',
            verificationMethod: input.method,
            verificationResult: input.result,
            verifiedAt: now,
            correctionDueAt: addDays(now, TRADER_CORRECTION_WINDOW_DAYS),
          },
    );
    await appendVerificationEvent(tx, {
      traderProfileId: existing.id,
      kind: reliable ? 'verified' : 'correction_requested',
      actorKind: 'operator',
      actorOxyUserId: operatorOxyUserId,
      method: input.method,
      result: input.result,
      ...(input.detail ? { detail: input.detail } : {}),
    });
    return next;
  });
  return toTraderProfileDTO(row);
}

/** Operator: ask for a correction without a verification result (missing or unclear data). */
export async function requestTraderCorrection(
  traderProfileId: string,
  operatorOxyUserId: string,
  detail: string,
): Promise<TraderProfileDTO> {
  const now = new Date();
  const row = await getDb().transaction(async (tx) => {
    const existing = await findTraderProfileById(traderProfileId, tx);
    if (!existing) throw notFound('No such trader profile');
    if (existing.status === 'suspended') throw conflict('The trader is already suspended');
    const next = await setTraderStatus(tx, existing.id, {
      status: 'correction_requested',
      correctionDueAt: addDays(now, TRADER_CORRECTION_WINDOW_DAYS),
    });
    await appendVerificationEvent(tx, {
      traderProfileId: existing.id,
      kind: 'correction_requested',
      actorKind: 'operator',
      actorOxyUserId: operatorOxyUserId,
      detail,
    });
    return next;
  });
  return toTraderProfileDTO(row);
}

/** Suspend consumer sales (an unanswered correction, or an unreliable trader). */
export async function suspendTrader(
  traderProfileId: string,
  actor: { kind: 'operator'; oxyUserId: string } | { kind: 'system' },
  detail: string,
): Promise<TraderProfileDTO> {
  const row = await getDb().transaction(async (tx) => {
    const existing = await findTraderProfileById(traderProfileId, tx);
    if (!existing) throw notFound('No such trader profile');
    if (existing.status === 'suspended') return existing;
    const next = await setTraderStatus(tx, existing.id, { status: 'suspended' });
    await appendVerificationEvent(tx, {
      traderProfileId: existing.id,
      kind: 'suspended',
      actorKind: actor.kind,
      ...(actor.kind === 'operator' ? { actorOxyUserId: actor.oxyUserId } : {}),
      detail,
    });
    return next;
  });
  return toTraderProfileDTO(row);
}

/** Operator: lift a suspension. The trader goes back to `pending`, never straight to `verified`. */
export async function reinstateTrader(
  traderProfileId: string,
  operatorOxyUserId: string,
  detail: string,
): Promise<TraderProfileDTO> {
  const row = await getDb().transaction(async (tx) => {
    const existing = await findTraderProfileById(traderProfileId, tx);
    if (!existing) throw notFound('No such trader profile');
    if (existing.status !== 'suspended') throw conflict('The trader is not suspended');
    const next = await setTraderStatus(tx, existing.id, {
      status: 'pending',
      verificationMethod: null,
      verificationResult: null,
      verifiedAt: null,
      correctionDueAt: null,
    });
    await appendVerificationEvent(tx, {
      traderProfileId: existing.id,
      kind: 'reinstated',
      actorKind: 'operator',
      actorOxyUserId: operatorOxyUserId,
      detail,
    });
    return next;
  });
  return toTraderProfileDTO(row);
}

/** The trading relationship ended: start the six-month retention clock (Art. 30(5)). */
export async function endTraderRelationship(
  ownerType: TraderOwnerType,
  ownerId: string,
  at: Date = new Date(),
): Promise<TraderProfileDTO | null> {
  const row = await getDb().transaction(async (tx) => {
    const existing = await findTraderProfile(ownerType, ownerId, tx);
    if (!existing) return null;
    if (existing.relationshipEndedAt) return existing;
    const next = await setTraderStatus(tx, existing.id, {
      status: existing.status,
      relationshipEndedAt: at,
      retainUntil: addMonths(at, TRADER_RETENTION_MONTHS_AFTER_RELATIONSHIP),
    });
    await appendVerificationEvent(tx, {
      traderProfileId: existing.id,
      kind: 'relationship_ended',
      actorKind: 'system',
    });
    return next;
  });
  return row ? toTraderProfileDTO(row) : null;
}

/** Suspend every trader whose correction window has lapsed. Returns how many. */
export async function suspendLapsedCorrections(
  now: Date,
  lapsed: readonly TraderProfileRecord[],
): Promise<number> {
  let count = 0;
  for (const row of lapsed) {
    if (!row.correctionDueAt || row.correctionDueAt > now) continue;
    await suspendTrader(
      row.id,
      { kind: 'system' },
      'Correction window elapsed without the requested correction.',
    );
    count += 1;
  }
  return count;
}
