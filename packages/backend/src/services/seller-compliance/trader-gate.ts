/**
 * Who may offer products to consumers (DSA Art. 30; Omnibus Directive).
 *
 * Two questions, asked in two different places, and kept apart on purpose:
 *
 *  1. `evaluatePublishGate` — may this seller put a NEW offer on sale? It asks for a
 *     declaration, and from a declared trader a VERIFIED trader profile. It runs at
 *     the HTTP edge of the two person-facing publication paths (direct create and
 *     draft publish), so the services, connectors and imports below it keep their
 *     contracts.
 *  2. `isTraderSuspended` — must checkout refuse offers that are already live?
 *     Only a SUSPENDED trader. An unverified one keeps its existing listings until
 *     the correction window runs out and the trader is suspended: stopping live
 *     sales on a deploy would take working shops off sale for a form nobody has
 *     been asked to fill in yet.
 *
 * Stores are traders by definition. They are NOT refused at publication today:
 * connector imports publish on a store's behalf and would stall for every existing
 * merchant on the day this ships. A store is asked to verify through the same
 * correction workflow an operator starts (`requestTraderCorrection`), and what
 * enforces it is the suspension at the end of that window.
 */

import type { SellerPublishBlock, TraderOwnerType } from '@mercaria/shared-types';
import {
  findTraderProfile,
  findTraderProfilesByOwners,
} from '../../db/sellerCompliance/sellerComplianceRepository.js';
import { findSellerProfile } from '../../db/buyers/sellerProfileRepository.js';
import { findDac7StoppedSellerKeys } from '../dac7/collection.service.js';

export type PublishGateRefusal = SellerPublishBlock;

export type PublishGateOutcome =
  | { readonly allowed: true; readonly reason?: undefined }
  | { readonly allowed: false; readonly reason: PublishGateRefusal };

/** May this person put a NEW offer on sale to consumers? */
export async function evaluatePublishGate(oxyUserId: string): Promise<PublishGateOutcome> {
  // DAC7: a seller who ignored the request and both reminders, and whom an operator has
  // stopped once the 60 days ran out. Providing the information lifts it at once.
  if ((await findDac7StoppedSellerKeys([`user:${oxyUserId}`])).length > 0) {
    return { allowed: false, reason: 'dac7_information_required' };
  }
  const profile = await findSellerProfile(oxyUserId);
  if (profile === null || profile.legalType === null) {
    return { allowed: false, reason: 'seller_type_declaration_required' };
  }
  if (profile.repromptRequiredAt !== null) {
    return { allowed: false, reason: 'seller_type_reprompt_required' };
  }
  if (profile.legalType === 'private') return { allowed: true };

  const trader = await findTraderProfile('user', oxyUserId);
  if (trader === null || trader.status === 'draft' || trader.status === 'pending') {
    return { allowed: false, reason: 'trader_verification_required' };
  }
  if (trader.status === 'suspended') return { allowed: false, reason: 'trader_suspended' };
  if (trader.status === 'correction_requested') {
    return { allowed: false, reason: 'trader_verification_required' };
  }
  return { allowed: true };
}

/** Which of these sellers' trader profiles are suspended? Keys are `store:<id>` / `user:<id>`. */
export async function findSuspendedSellerKeys(sellerKeys: readonly string[]): Promise<string[]> {
  const byType: Record<TraderOwnerType, string[]> = { store: [], user: [] };
  for (const key of sellerKeys) {
    for (const ownerType of ['store', 'user'] as const) {
      const prefix = `${ownerType}:`;
      if (key.startsWith(prefix) && key.length > prefix.length) {
        byType[ownerType].push(key.slice(prefix.length));
      }
    }
  }
  const [stores, users] = await Promise.all([
    findTraderProfilesByOwners('store', byType.store),
    findTraderProfilesByOwners('user', byType.user),
  ]);
  const suspended = [...stores, ...users]
    .filter((profile) => profile.status === 'suspended')
    .map((profile) => `${profile.ownerType}:${profile.ownerId}`);
  // A DAC7 stop refuses checkout the same way a trader suspension does.
  const stopped = await findDac7StoppedSellerKeys(sellerKeys);
  return [...new Set([...suspended, ...stopped])];
}
