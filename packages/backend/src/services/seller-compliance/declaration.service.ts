/**
 * A seller's declaration: trader or private seller (Omnibus Directive; DSA Art. 30).
 *
 * Append-only: every call adds a `seller_type_declarations` row, and the row that
 * is newest is the seller's current answer, mirrored on `seller_profiles.legal_type`
 * by `recordDeclaration` in the SAME transaction. Declaring the same type twice is
 * still recorded (a re-confirmation answers a re-prompt, and the log shows it).
 *
 * A seller who declares `trader` is only BLOCKED from selling to consumers until
 * their trader profile is verified (`trader-gate.ts`); declaring is not itself
 * verification.
 */

import type {
  DeclareSellerTypeInput,
  SellerComplianceStatus,
  SellerTypeDeclarationDTO,
  SellerTypeDeclarationSource,
} from '@mercaria/shared-types';
import { getDb } from '../../db/postgres.js';
import {
  findLatestDeclaration,
  listDeclarations,
  recordDeclaration,
  type SellerTypeDeclarationRecord,
} from '../../db/sellerCompliance/sellerComplianceRepository.js';
import { findSellerProfile } from '../../db/buyers/sellerProfileRepository.js';
import { getTraderProfileView } from './trader-profile.service.js';

export function toDeclarationDTO(row: SellerTypeDeclarationRecord): SellerTypeDeclarationDTO {
  return {
    id: row.id,
    sellerType: row.sellerType,
    ...(row.previousType ? { previousType: row.previousType } : {}),
    source: row.source,
    termsVersion: row.termsVersion,
    declaredAt: row.createdAt.toISOString(),
  };
}

/** Declare (or re-declare) the seller's type. Returns the new current status. */
export async function declareSellerType(
  oxyUserId: string,
  input: DeclareSellerTypeInput,
  source: Extract<SellerTypeDeclarationSource, 'first_listing' | 'settings' | 'reprompt'>,
): Promise<SellerComplianceStatus> {
  await getDb().transaction(async (tx) => {
    const previous = await findLatestDeclaration(oxyUserId, tx);
    await recordDeclaration(tx, {
      oxyUserId,
      sellerType: input.sellerType,
      previousType: previous?.sellerType ?? null,
      source,
      termsVersion: input.termsVersion,
    });
  });
  return getSellerComplianceStatus(oxyUserId);
}

/** A correction by Mercaria staff, audited by the actor on the row. */
export async function declareSellerTypeAsOperator(
  oxyUserId: string,
  operatorOxyUserId: string,
  input: DeclareSellerTypeInput,
): Promise<SellerComplianceStatus> {
  await getDb().transaction(async (tx) => {
    const previous = await findLatestDeclaration(oxyUserId, tx);
    await recordDeclaration(tx, {
      oxyUserId,
      sellerType: input.sellerType,
      previousType: previous?.sellerType ?? null,
      source: 'operator',
      termsVersion: input.termsVersion,
      actorOxyUserId: operatorOxyUserId,
    });
  });
  return getSellerComplianceStatus(oxyUserId);
}

export async function getSellerComplianceStatus(
  oxyUserId: string,
): Promise<SellerComplianceStatus> {
  const [profile, trader] = await Promise.all([
    findSellerProfile(oxyUserId),
    getTraderProfileView('user', oxyUserId),
  ]);
  return {
    sellerType: profile?.legalType ?? null,
    ...(profile?.legalTypeDeclaredAt
      ? { declaredAt: profile.legalTypeDeclaredAt.toISOString() }
      : {}),
    repromptRequired: profile?.repromptRequiredAt != null,
    ...(trader ? { trader } : {}),
  };
}

export async function getDeclarationHistory(
  oxyUserId: string,
): Promise<SellerTypeDeclarationDTO[]> {
  return (await listDeclarations(oxyUserId)).map(toDeclarationDTO);
}
