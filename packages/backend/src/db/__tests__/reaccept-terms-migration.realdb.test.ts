/**
 * Migration 0202's data step: sellers who were `ready` under the platform-charge
 * model become `action_required` until they accept the payment terms (ADR 0022 D6).
 *
 * Its OWN throwaway database, because the statement is deliberately global — it
 * touches every `provider_accounts` row — and in the shared suite database it
 * would reach other files' sellers. The migration has already run on an empty
 * database by the time the rows below exist, so the block is read out of the SQL
 * file and run against them: what is asserted is the statement that ships.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from '@oxy.so/db';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import * as schema from '../schema/index.js';
import type { Database } from '../postgres.js';
import { createMercariaTestDatabase, dropMercariaTestDatabase } from '../testDatabase.js';
import {
  applyProviderAccountState,
  insertProviderAccount,
} from '../payments/providerAccountRepository.js';

const MIGRATION = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'drizzle',
  '0202_peable_direct_charges.sql',
);
const ADMIN_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgres://mercaria:mercaria@127.0.0.1:5435/mercaria_dev';

let databaseUrl: string;
let client: postgres.Sql;
let db: Database;

beforeAll(async () => {
  databaseUrl = await createMercariaTestDatabase(ADMIN_URL);
  const instance = createDatabase({
    databaseUrl,
    schema,
    client: { max: 2, onnotice: () => undefined },
  });
  client = instance.client;
  db = instance.db;
}, 300_000);

afterAll(async () => {
  await client.end({ timeout: 5 });
  await dropMercariaTestDatabase(databaseUrl);
});

/** The statements between the block's markers, exactly as the migrator runs them. */
function reacceptBlock(): string {
  const sql = readFileSync(MIGRATION, 'utf8');
  const begin = sql.indexOf('-- oxy:handwritten-begin=provider_accounts_reaccept_terms');
  const end = sql.indexOf('-- oxy:handwritten-end=provider_accounts_reaccept_terms');
  expect(begin).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(begin);
  return sql.slice(begin, end);
}

async function seed(
  ownerId: string,
  options: { country?: string | null; state: 'ready' | 'action_required'; termsVersion?: string },
) {
  const account = await insertProviderAccount(db, {
    provider: 'peable',
    ownerType: 'store',
    ownerId,
    providerAccountId: `ca_${ownerId}`,
    ...(options.country === null ? {} : { country: options.country ?? 'US' }),
  });
  await applyProviderAccountState(db, {
    id: account.id,
    state: {
      onboardingState: options.state,
      chargesEnabled: true,
      payoutsEnabled: true,
      transfersCapability: 'active',
      requirementsCurrentlyDue: 0,
      requirementsEventuallyDue: 0,
      requirementsPastDue: 0,
      requirementsPendingVerification: 0,
      disabledReasonCodes: [],
      ...(options.termsVersion ? { termsVersion: options.termsVersion } : {}),
      syncedAt: new Date(),
    },
  });
  return account.id;
}

async function stateOf(id: string) {
  const [row] = await db
    .select({
      state: schema.providerAccounts.onboardingState,
      activatedAt: schema.providerAccounts.activatedAt,
    })
    .from(schema.providerAccounts)
    .where(eq(schema.providerAccounts.id, id));
  return row;
}

describe('migration 0202 re-asks card sellers for the payment terms', () => {
  it('makes a ready seller with no recorded acceptance action_required, and nobody else', async () => {
    const legacy = await seed('legacy', { state: 'ready' });
    const accepted = await seed('accepted', { state: 'ready', termsVersion: '2026-12-02.1' });
    const onboarding = await seed('onboarding', { state: 'action_required' });
    // A FairCoin-only seller has no card half (no country): nothing to re-accept.
    const faircoinOnly = await seed('faircoin', { state: 'ready', country: null });
    const before = await stateOf(legacy);
    expect(before?.state).toBe('ready');
    expect(before?.activatedAt).not.toBeNull();

    await client.unsafe(reacceptBlock());

    const after = await stateOf(legacy);
    expect(after?.state).toBe('action_required');
    // The date a seller was first able to sell is history, not readiness.
    expect(after?.activatedAt).toEqual(before?.activatedAt);
    expect((await stateOf(accepted))?.state).toBe('ready');
    expect((await stateOf(onboarding))?.state).toBe('action_required');
    expect((await stateOf(faircoinOnly))?.state).toBe('ready');

    // Re-running it is a no-op: it only ever narrows `ready`.
    await client.unsafe(reacceptBlock());
    expect((await stateOf(accepted))?.state).toBe('ready');
  });
});
