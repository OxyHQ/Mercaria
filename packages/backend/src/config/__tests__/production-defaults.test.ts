/**
 * The two levers production never set, and what their defaults now are.
 *
 * Two public surfaces answered 404 in production for one shared reason: each
 * was mounted only behind a flag that defaulted OFF, and no deployment ever set
 * it (and the second also wanted a secret nobody provisioned).
 *
 *  - `GET /price-history` — `PRICE_HISTORY_PUBLIC_READS_ENABLED`.
 *  - `GET /out/:token` — `OUTBOUND_REDIRECT_ENABLED` + `OUTBOUND_TOKEN_SECRET`.
 *
 * The config is read ONCE at module load, so every case re-imports it under its
 * own environment. Nothing here needs a database: the config only reads strings.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

const DATABASE_URL = 'postgres://user:hunter2@db.internal.test:5432/mercaria';

const TOUCHED = [
  'DATABASE_URL',
  'PRICE_HISTORY_PUBLIC_READS_ENABLED',
  'OUTBOUND_REDIRECT_ENABLED',
  'OUTBOUND_TOKEN_SECRET',
] as const;

/** What the process had before this file touched it, restored after every case. */
const ORIGINAL: Partial<Record<(typeof TOUCHED)[number], string | undefined>> = {};
for (const name of TOUCHED) ORIGINAL[name] = process.env[name];

async function loadConfig(env: Partial<Record<(typeof TOUCHED)[number], string | undefined>>) {
  vi.resetModules();
  // A plain `process.env` write (not `vi.stubEnv`): this file also runs under
  // Bun's runner (`test:bun`), whose vitest shim has no `stubEnv`. An absent
  // variable is DELETED, because `''` and unset read the same through `boolEnv`
  // but this file is about the unset case.
  for (const name of TOUCHED) {
    const value = env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  const { config } = await import('../index.js');
  return config;
}

function restoreEnv(): void {
  for (const name of TOUCHED) {
    const value = ORIGINAL[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

describe('production defaults', () => {
  afterEach(() => {
    restoreEnv();
    vi.resetModules();
  });

  describe('/price-history', () => {
    it('is mounted by default, with no environment variable set', async () => {
      const config = await loadConfig({ DATABASE_URL });
      expect(config.priceHistory.publicReadsEnabled).toBe(true);
    });

    it('can still be taken down with PRICE_HISTORY_PUBLIC_READS_ENABLED=false', async () => {
      const config = await loadConfig({
        DATABASE_URL,
        PRICE_HISTORY_PUBLIC_READS_ENABLED: 'false',
      });
      expect(config.priceHistory.publicReadsEnabled).toBe(false);
    });
  });

  describe('/out/:token', () => {
    it('is mounted by default with a signing key derived from the database credential', async () => {
      const config = await loadConfig({ DATABASE_URL });
      expect(config.affiliateOutbound.redirectEnabled).toBe(true);
      const secret = config.affiliateOutbound.tokenSecret;
      expect(secret).toMatch(/^[0-9a-f]{64}$/u);
      // A DERIVATION, never the credential itself.
      expect(secret).not.toContain('hunter2');
      expect(secret).not.toBe(DATABASE_URL);
    });

    it('derives the SAME key on every task, so a token minted by one verifies on another', async () => {
      const first = await loadConfig({ DATABASE_URL });
      const firstSecret = first.affiliateOutbound.tokenSecret;
      const second = await loadConfig({ DATABASE_URL });
      expect(second.affiliateOutbound.tokenSecret).toBe(firstSecret);
    });

    it('derives a DIFFERENT key for a different database, so deployments do not share one', async () => {
      const first = await loadConfig({ DATABASE_URL });
      const other = await loadConfig({
        DATABASE_URL: 'postgres://user:other@db.internal.test:5432/mercaria',
      });
      expect(other.affiliateOutbound.tokenSecret).not.toBe(first.affiliateOutbound.tokenSecret);
    });

    it('prefers an explicit OUTBOUND_TOKEN_SECRET over the derivation', async () => {
      const config = await loadConfig({ DATABASE_URL, OUTBOUND_TOKEN_SECRET: '  explicit-key  ' });
      expect(config.affiliateOutbound.redirectEnabled).toBe(true);
      expect(config.affiliateOutbound.tokenSecret).toBe('explicit-key');
    });

    it('can be taken down with OUTBOUND_REDIRECT_ENABLED=false', async () => {
      const config = await loadConfig({ DATABASE_URL, OUTBOUND_REDIRECT_ENABLED: 'false' });
      expect(config.affiliateOutbound.redirectEnabled).toBe(false);
    });
  });
});
