import { describe, expect, it } from 'vitest';
import { ReadCache } from '../swr-cache.js';

const OPTIONS = { ttlMs: 1_000, staleMs: 10_000 } as const;

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => void (now += ms) };
}

/** Let the background refresh of a stale hit settle. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('ReadCache', () => {
  it('shares one computation between concurrent cold requests', async () => {
    const cache = new ReadCache(clock().now);
    let loads = 0;
    const load = async () => {
      loads += 1;
      await settle();
      return 'page';
    };
    const results = await Promise.all([
      cache.get('k', OPTIONS, load),
      cache.get('k', OPTIONS, load),
      cache.get('k', OPTIONS, load),
    ]);
    expect(results).toEqual(['page', 'page', 'page']);
    expect(loads).toBe(1);
  });

  it('serves a fresh value from memory without loading again', async () => {
    const time = clock();
    const cache = new ReadCache(time.now);
    let loads = 0;
    const load = async () => ++loads;
    expect(await cache.get('k', OPTIONS, load)).toBe(1);
    time.advance(OPTIONS.ttlMs);
    expect(await cache.get('k', OPTIONS, load)).toBe(1);
    expect(loads).toBe(1);
  });

  it('serves the stale value at once and refreshes once in the background', async () => {
    const time = clock();
    const cache = new ReadCache(time.now);
    let loads = 0;
    const load = async () => ++loads;
    await cache.get('k', OPTIONS, load);
    time.advance(OPTIONS.ttlMs + 1);

    const [a, b] = await Promise.all([
      cache.get('k', OPTIONS, load),
      cache.get('k', OPTIONS, load),
    ]);
    expect([a, b]).toEqual([1, 1]);
    await settle();
    expect(loads).toBe(2);
    expect(await cache.get('k', OPTIONS, load)).toBe(2);
  });

  it('keeps the last good value when a background refresh fails', async () => {
    const time = clock();
    const cache = new ReadCache(time.now);
    await cache.get('k', OPTIONS, async () => 'good');
    time.advance(OPTIONS.ttlMs + 1);
    const failing = async (): Promise<string> => {
      throw new Error('database down');
    };
    expect(await cache.get('k', OPTIONS, failing)).toBe('good');
    await settle();
    expect(await cache.get('k', OPTIONS, failing)).toBe('good');
  });

  it('serves an expired value rather than an error when the source is down', async () => {
    const time = clock();
    const cache = new ReadCache(time.now);
    await cache.get('k', OPTIONS, async () => 'good');
    time.advance(OPTIONS.ttlMs + OPTIONS.staleMs + 1);
    const value = await cache.get('k', OPTIONS, async (): Promise<string> => {
      throw new Error('database down');
    });
    expect(value).toBe('good');
  });

  it('throws on a cold miss that fails, and does not cache the error', async () => {
    const cache = new ReadCache(clock().now);
    await expect(
      cache.get('k', OPTIONS, async (): Promise<string> => {
        throw new Error('database down');
      }),
    ).rejects.toThrow('database down');
    expect(await cache.get('k', OPTIONS, async () => 'recovered')).toBe('recovered');
  });

  it('keeps keys apart', async () => {
    const cache = new ReadCache(clock().now);
    expect(await cache.get('a', OPTIONS, async () => 'A')).toBe('A');
    expect(await cache.get('b', OPTIONS, async () => 'B')).toBe('B');
  });
});
