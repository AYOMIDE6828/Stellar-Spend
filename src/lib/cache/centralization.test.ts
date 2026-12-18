import { beforeEach, describe, expect, it, vi } from 'vitest';

const { entries, set, del, flushPattern } = vi.hoisted(() => ({
  entries: new Map<string, string>(),
  set: vi.fn(async (key: string, value: string) => { entries.set(key, value); }),
  del: vi.fn(async (key: string) => { entries.delete(key); }),
  flushPattern: vi.fn(async (pattern: string) => {
    for (const key of entries.keys()) {
      if (key.startsWith(pattern.slice(0, -1))) entries.delete(key);
    }
  }),
}));

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('./client', () => ({
  getCacheClient: () => ({
    get: async (key: string) => entries.get(key) ?? null,
    set,
    del,
    flushPattern,
  }),
}));

import { CacheKey, TTL } from './keys';
import {
  getCachedCurrencies,
  getCachedInstitutions,
  getCachedQuote,
  getCachedRate,
  getCachedTransaction,
  invalidateCurrencies,
  invalidateInstitutions,
  invalidateQuotes,
  invalidateRate,
  invalidateTransaction,
} from './service';

describe('central cache keys and invalidation (#1632)', () => {
  beforeEach(() => {
    entries.clear();
    set.mockClear();
    del.mockClear();
    flushPattern.mockClear();
  });

  it('uses the key and TTL defined for each cache family', async () => {
    await getCachedRate('usd', async () => 1);
    await getCachedQuote('100', 'usd', 'bank', async () => ({ amount: 100 }));
    await getCachedCurrencies(async () => ['USD']);
    await getCachedInstitutions('usd', async () => ['bank']);
    await getCachedTransaction('tx-1', async () => ({ status: 'pending' }));

    expect(set).toHaveBeenCalledWith(CacheKey.rate('usd'), expect.any(String), TTL.RATE * 2);
    expect(set).toHaveBeenCalledWith(CacheKey.quote('100', 'usd', 'bank'), expect.any(String), TTL.QUOTE * 2);
    expect(set).toHaveBeenCalledWith(CacheKey.currencies(), expect.any(String), TTL.CURRENCIES * 2);
    expect(set).toHaveBeenCalledWith(CacheKey.institutions('usd'), expect.any(String), TTL.INSTITUTIONS * 2);
    expect(set).toHaveBeenCalledWith(CacheKey.transaction('tx-1'), expect.any(String), TTL.TRANSACTION * 2);
  });

  it('invalidates the same normalized keys used to populate entries', async () => {
    await getCachedRate('usd', async () => 1);
    await getCachedCurrencies(async () => ['USD']);
    await getCachedInstitutions('usd', async () => ['bank']);
    await getCachedTransaction('tx-1', async () => ({ status: 'pending' }));

    await invalidateRate('USD');
    await invalidateCurrencies();
    await invalidateInstitutions('USD');
    await invalidateTransaction('tx-1');

    expect(del.mock.calls.map(([key]) => key)).toEqual([
      CacheKey.rate('usd'),
      CacheKey.currencies(),
      CacheKey.institutions('usd'),
      CacheKey.transaction('tx-1'),
    ]);
    expect(entries.size).toBe(0);
  });

  it('invalidates every quote and institution entry by family', async () => {
    await getCachedQuote('100', 'USD', 'bank', async () => 1);
    await getCachedQuote('200', 'USD', 'bank', async () => 2);
    await getCachedInstitutions('USD', async () => ['a']);
    await getCachedInstitutions('EUR', async () => ['b']);

    await invalidateQuotes();
    await invalidateInstitutions();

    expect(flushPattern).toHaveBeenCalledWith('quote:*');
    expect(flushPattern).toHaveBeenCalledWith('institutions:*');
    expect(entries.size).toBe(0);
  });

  it('coalesces concurrent cold misses for one key into one fetch', async () => {
    let resolveFetch!: (value: number) => void;
    const fetcher = vi.fn(() => new Promise<number>((resolve) => { resolveFetch = resolve; }));

    const first = getCachedRate('USD', fetcher);
    const second = getCachedRate('usd', fetcher);
    await Promise.resolve();
    await Promise.resolve();

    expect(fetcher).toHaveBeenCalledTimes(1);
    resolveFetch(1.25);
    await expect(Promise.all([first, second])).resolves.toEqual([1.25, 1.25]);
  });
});
