/**
 * Notice and action against a real server (DSA Art. 16, 17, 20, 22): an account-less
 * notice gets a receipt, a child-abuse notice may omit identity and any other may not,
 * a trusted flagger jumps the queue, a decision writes two statements in one
 * transaction and applies its effect through moderation's own, a statement can never
 * be edited, and a complaint is refused to anyone it was not addressed to.
 *
 * Every store, listing and identifier is minted by this file under its own RUN id.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import { closePostgres, connectPostgres, type Database } from '../../../db/postgres.js';
import { listings } from '../../../db/schema/catalog.js';
import { stores } from '../../../db/schema/stores.js';
import { dsaNotices, dsaStatementsOfReasons } from '../../../db/schema/dsaNotices.js';
import {
  insertTrustedFlagger,
  listNotices,
  revokeTrustedFlagger,
} from '../../../db/dsaNotices/dsaNoticeRepository.js';
import {
  decideComplaintOutcome,
  decideNotice,
  getNoticeStatus,
  logEmailComplaint,
  submitComplaint,
  submitNotice,
} from '../notice.service.js';
import { isReference, newReference } from '../references.js';

let db: Database;
const RUN = uuidv7().slice(-12);

beforeAll(async () => {
  db = await connectPostgres();
}, 120_000);

afterAll(async () => {
  await closePostgres();
});

/** Drizzle wraps a server error as "Failed query"; the trigger's own message is on `cause`. */
async function expectRefusedByDatabase(run: PromiseLike<unknown>, message: RegExp): Promise<void> {
  const error = await Promise.resolve(run).then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error, 'the statement must be refused').toBeInstanceOf(Error);
  const cause = (error as Error & { cause?: unknown }).cause;
  expect(`${(error as Error).message} ${cause instanceof Error ? cause.message : ''}`).toMatch(
    message,
  );
}

async function mintListing(): Promise<{ listingId: string; ownerOxyAccountId: string }> {
  const ownerOxyAccountId = `realdb-dsa-owner-${RUN}-${uuidv7().slice(-5)}`;
  const [store] = await db
    .insert(stores)
    .values({
      oxyAccountId: ownerOxyAccountId,
      handle: `dsa-${RUN}-${uuidv7().slice(-5)}`,
      name: 'DSA store',
      description: '',
      brandColor: '#101010',
    })
    .returning({ id: stores.id });
  const [listing] = await db
    .insert(listings)
    .values({
      ownerType: 'store',
      storeId: store!.id,
      title: 'Reported thing',
      description: '',
      condition: 'new',
      conditionAssertion: 'seller_declared',
      status: 'active',
    })
    .returning({ id: listings.id });
  return { listingId: listing!.id, ownerOxyAccountId };
}

const base = (listingId: string) => ({
  subjectType: 'listing' as const,
  subjectId: listingId,
  exactUrl: `https://mercaria.co/products/${listingId}`,
  reasonKind: 'illegal' as const,
  explanation: 'This kettle has no CE marking and is sold as certified.',
  goodFaithDeclared: true as const,
});

const DECISION = {
  decision: 'restricted' as const,
  facts: 'The listing claims a certification the product does not carry.',
  ground: { kind: 'illegal_content' as const, detail: 'General Product Safety Regulation' },
};

describe('references', () => {
  it('are unguessable, typed by prefix and recognised only in their own shape', () => {
    const ref = newReference('NA');
    expect(isReference(ref, 'NA')).toBe(true);
    expect(isReference(ref, 'SR')).toBe(false);
    expect(isReference('NA-short', 'NA')).toBe(false);
    expect(newReference('NA')).not.toBe(ref);
  });
});

describe('submitting a notice without an account', () => {
  it('returns a receipt, and the status page carries no personal data', async () => {
    const { listingId } = await mintListing();
    const receipt = await submitNotice(
      { ...base(listingId), reporterName: 'Ada Buyer', reporterEmail: `Ada-${RUN}@Example.test` },
      {},
    );
    expect(isReference(receipt.reference, 'NA')).toBe(true);
    expect(receipt.status).toBe('received');

    const status = await getNoticeStatus(receipt.reference);
    expect(status.status).toBe('received');
    expect(JSON.stringify(status)).not.toContain('Ada');
    expect(JSON.stringify(status)).not.toContain('example.test');

    const [row] = await db
      .select()
      .from(dsaNotices)
      .where(eq(dsaNotices.reference, receipt.reference));
    expect(row?.reporterEmail).toBe(`ada-${RUN}@example.test`);
    expect(row?.reporterOxyUserId).toBeNull();
  });

  it('requires the declaration, and identity unless it is a child-abuse report', async () => {
    const { listingId } = await mintListing();
    await expect(
      submitNotice(
        {
          ...base(listingId),
          goodFaithDeclared: false,
          reporterName: 'A',
          reporterEmail: 'a@b.test',
        },
        {},
      ),
    ).rejects.toThrow(/declaration/);
    await expect(submitNotice({ ...base(listingId) }, {})).rejects.toThrow(/name and email/);
    const anonymousCsam = await submitNotice({ ...base(listingId), csam: true }, {});
    expect(anonymousCsam.status).toBe('received');
    const [row] = await db
      .select()
      .from(dsaNotices)
      .where(eq(dsaNotices.reference, anonymousCsam.reference));
    expect(row?.reporterEmail).toBeNull();
    // The database says the same as the service: no identity, and not child abuse, is refused.
    await expectRefusedByDatabase(
      db.insert(dsaNotices).values({
        reference: newReference('NA'),
        subjectType: 'listing',
        subjectId: listingId,
        exactUrl: 'https://mercaria.co/x',
        reasonKind: 'rules',
        explanation: 'x',
        goodFaithDeclaredAt: new Date(),
      }),
      /dsa_notices_identity_check|violates check/,
    );
  });

  it('refuses a URL that is not http(s)', async () => {
    const { listingId } = await mintListing();
    await expect(
      submitNotice(
        {
          ...base(listingId),
          exactUrl: 'javascript:alert(1)',
          reporterName: 'A',
          reporterEmail: 'a@b.test',
        },
        {},
      ),
    ).rejects.toThrow(/http/);
  });
});

describe('trusted flaggers', () => {
  it('jump the queue while active, and stop when revoked', async () => {
    const { listingId } = await mintListing();
    const email = `flagger-${RUN}@trusted.test`;
    const flagger = await insertTrustedFlagger(db, {
      identifierKind: 'email',
      identifier: email,
      name: 'A trusted organisation',
      awardedByOxyUserId: 'op-dsa',
      awardedAt: new Date(),
    });

    const ordinary = await submitNotice(
      { ...base(listingId), reporterName: 'Ordinary', reporterEmail: `ord-${RUN}@x.test` },
      {},
    );
    const trusted = await submitNotice(
      { ...base(listingId), reporterName: 'Trusted', reporterEmail: email.toUpperCase() },
      {},
    );
    const queue = await listNotices({ status: 'received', limit: 100 });
    const refs = queue.map((row) => row.reference);
    expect(refs.indexOf(trusted.reference)).toBeLessThan(refs.indexOf(ordinary.reference));
    expect(queue.find((row) => row.reference === trusted.reference)?.priority).toBe(true);
    expect(queue.find((row) => row.reference === ordinary.reference)?.priority).toBe(false);

    expect(await revokeTrustedFlagger(flagger.id, new Date())).toBe(true);
    const later = await submitNotice(
      { ...base(listingId), reporterName: 'Trusted', reporterEmail: email },
      {},
    );
    const [laterRow] = await db
      .select()
      .from(dsaNotices)
      .where(eq(dsaNotices.reference, later.reference));
    expect(laterRow?.priority).toBe(false);
  });
});

describe('deciding a notice', () => {
  it('writes a statement for the seller and one for the notifier, restricts the listing, once', async () => {
    const { listingId, ownerOxyAccountId } = await mintListing();
    const receipt = await submitNotice(
      { ...base(listingId), reporterName: 'Ada', reporterEmail: `d-${RUN}@x.test` },
      {},
    );
    const [notice] = await db
      .select()
      .from(dsaNotices)
      .where(eq(dsaNotices.reference, receipt.reference));

    const decided = await decideNotice(notice!.id, 'op-dsa', DECISION);
    expect(decided.sellerStatement?.decision).toBe('restricted');
    expect(decided.sellerStatement?.redress.internalComplaint.email).toBe('legal@oxy.so');
    expect(decided.sellerStatement?.automatedDecision).toBe(false);
    expect(decided.notifierStatement.reference).not.toBe(decided.sellerStatement?.reference);

    const [listing] = await db
      .select({ status: listings.status })
      .from(listings)
      .where(eq(listings.id, listingId));
    expect(listing?.status).toBe('restricted');

    const status = await getNoticeStatus(receipt.reference);
    expect(status.status).toBe('decided');
    expect(status.statement?.facts).toBe(DECISION.facts);
    // Never the reporter, in either direction.
    expect(JSON.stringify(decided)).not.toContain('Ada');

    const sellerRows = await db
      .select()
      .from(dsaStatementsOfReasons)
      .where(eq(dsaStatementsOfReasons.recipientOxyUserId, ownerOxyAccountId));
    expect(sellerRows).toHaveLength(1);

    await expect(decideNotice(notice!.id, 'op-dsa', DECISION)).rejects.toThrow(
      /already been decided/,
    );
  });

  it('no_action tells the notifier and changes nothing', async () => {
    const { listingId } = await mintListing();
    const receipt = await submitNotice(
      { ...base(listingId), reporterName: 'Ada', reporterEmail: `n-${RUN}@x.test` },
      {},
    );
    const [notice] = await db
      .select()
      .from(dsaNotices)
      .where(eq(dsaNotices.reference, receipt.reference));
    const decided = await decideNotice(notice!.id, 'op-dsa', {
      ...DECISION,
      decision: 'no_action',
    });
    expect(decided.sellerStatement).toBeUndefined();
    expect(decided.notifierStatement.decision).toBe('no_action');
    const [listing] = await db
      .select({ status: listings.status })
      .from(listings)
      .where(eq(listings.id, listingId));
    expect(listing?.status).toBe('active');
  });

  it('never lets a statement be edited or deleted', async () => {
    const { listingId } = await mintListing();
    const receipt = await submitNotice(
      { ...base(listingId), reporterName: 'Ada', reporterEmail: `i-${RUN}@x.test` },
      {},
    );
    const [notice] = await db
      .select()
      .from(dsaNotices)
      .where(eq(dsaNotices.reference, receipt.reference));
    const decided = await decideNotice(notice!.id, 'op-dsa', DECISION);
    await expectRefusedByDatabase(
      db
        .update(dsaStatementsOfReasons)
        .set({ facts: 'changed' })
        .where(eq(dsaStatementsOfReasons.reference, decided.sellerStatement!.reference)),
      /append-only/,
    );
    await expectRefusedByDatabase(
      db
        .delete(dsaStatementsOfReasons)
        .where(eq(dsaStatementsOfReasons.reference, decided.sellerStatement!.reference)),
      /append-only/,
    );
  });
});

describe('complaints (Art. 20)', () => {
  async function decided() {
    const { listingId, ownerOxyAccountId } = await mintListing();
    const email = `c-${RUN}-${uuidv7().slice(-4)}@x.test`;
    const receipt = await submitNotice(
      { ...base(listingId), reporterName: 'Ada', reporterEmail: email },
      {},
    );
    const [notice] = await db
      .select()
      .from(dsaNotices)
      .where(eq(dsaNotices.reference, receipt.reference));
    const result = await decideNotice(notice!.id, 'op-dsa', DECISION);
    return { listingId, ownerOxyAccountId, email, result };
  }

  it('is refused to anyone the statement was not addressed to', async () => {
    const { result, email } = await decided();
    const sellerRef = result.sellerStatement!.reference;
    await expect(
      submitComplaint(
        { reference: sellerRef, explanation: 'I disagree.' },
        { oxyUserId: 'someone-else' },
      ),
    ).rejects.toThrow(/not addressed to you/);
    await expect(
      submitComplaint(
        { reference: sellerRef, explanation: 'I disagree.', complainantEmail: email },
        {},
      ),
    ).rejects.toThrow(/not addressed to you/);
    await expect(
      submitComplaint({ reference: 'SR-NOSUCHREFERENCE', explanation: 'x' }, { oxyUserId: 'x' }),
    ).rejects.toThrow(/No such statement/);
  });

  it('is accepted from the seller, and from an anonymous notifier by their email', async () => {
    const { result, ownerOxyAccountId, email } = await decided();
    const fromSeller = await submitComplaint(
      { reference: result.sellerStatement!.reference, explanation: 'The certificate is attached.' },
      { oxyUserId: ownerOxyAccountId },
    );
    expect(isReference(fromSeller.reference, 'CP')).toBe(true);
    const fromNotifier = await submitComplaint(
      {
        reference: result.notifierStatement.reference,
        explanation: 'You should have removed it.',
        complainantEmail: email.toUpperCase(),
      },
      {},
    );
    expect(fromNotifier.status).toBe('received');
  });

  it('refuses a complaint after the six-month window, naming where to write', async () => {
    const { result, ownerOxyAccountId } = await decided();
    const sevenMonths = new Date();
    sevenMonths.setUTCMonth(sevenMonths.getUTCMonth() + 7);
    await expect(
      submitComplaint(
        { reference: result.sellerStatement!.reference, explanation: 'Late.' },
        { oxyUserId: ownerOxyAccountId },
        sevenMonths,
      ),
    ).rejects.toThrow(/legal@oxy\.so/);
  });

  it('a reversed complaint relists the listing, once, and an upheld one does not', async () => {
    const reversed = await decided();
    const complaint = await submitComplaint(
      {
        reference: reversed.result.sellerStatement!.reference,
        explanation: 'Certificate attached.',
      },
      { oxyUserId: reversed.ownerOxyAccountId },
    );
    const row = await db.query.dsaComplaints.findFirst({
      where: (table, { eq: equals }) => equals(table.reference, complaint.reference),
    });
    await decideComplaintOutcome(row!.id, 'op-dsa', {
      outcome: 'reversed',
      reason: 'Certificate valid.',
    });
    const [relisted] = await db
      .select({ status: listings.status })
      .from(listings)
      .where(eq(listings.id, reversed.listingId));
    expect(relisted?.status).toBe('active');
    await expect(
      decideComplaintOutcome(row!.id, 'op-dsa', { outcome: 'reversed', reason: 'Again.' }),
    ).rejects.toThrow(/already been decided/);

    const upheld = await decided();
    const second = await submitComplaint(
      { reference: upheld.result.sellerStatement!.reference, explanation: 'Please reconsider.' },
      { oxyUserId: upheld.ownerOxyAccountId },
    );
    const secondRow = await db.query.dsaComplaints.findFirst({
      where: (table, { eq: equals }) => equals(table.reference, second.reference),
    });
    await decideComplaintOutcome(secondRow!.id, 'op-dsa', { outcome: 'upheld', reason: 'Stands.' });
    const [stillDown] = await db
      .select({ status: listings.status })
      .from(listings)
      .where(eq(listings.id, upheld.listingId));
    expect(stillDown?.status).toBe('restricted');
  });

  it('logs a complaint that arrived by email to legal@oxy.so', async () => {
    const { result } = await decided();
    const receipt = await logEmailComplaint('op-dsa', {
      statementReference: result.sellerStatement!.reference,
      complainantEmail: `Seller-${RUN}@Shop.test`,
      explanation: 'Sent to legal@oxy.so on Tuesday.',
    });
    const row = await db.query.dsaComplaints.findFirst({
      where: (table, { eq: equals }) => equals(table.reference, receipt.reference),
    });
    expect(row?.channel).toBe('email');
    expect(row?.complainantEmail).toBe(`seller-${RUN}@shop.test`);
    expect(row?.loggedByOxyUserId).toBe('op-dsa');
  });
});
