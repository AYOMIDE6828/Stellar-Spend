import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cacheMock = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  flushPattern: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/cache', () => ({
  getCacheClient: () => cacheMock,
}));

import { getFeatureFlags, setFlagOverrides, clearFlagOverrides } from '../server';
import { DEFAULT_FLAGS } from '../schema';

const CACHE_KEY = 'feature-flags:current';
const CACHE_TTL = 300;

describe('feature flag server entry point', () => {
  const originalEnv = process.env.NODE_ENV;

  beforeEach(() => {
    vi.clearAllMocks();
    cacheMock.get.mockResolvedValue(null);
    cacheMock.set.mockResolvedValue(undefined);
    cacheMock.flushPattern.mockResolvedValue(undefined);
    process.env.NODE_ENV = 'test';
  });

  afterEach(async () => {
    await clearFlagOverrides();
    process.env.NODE_ENV = originalEnv;
  });

  describe('getFeatureFlags', () => {
    it('resolves defaults on cache miss and writes the result to cache with a 300s TTL', async () => {
      const flags = await getFeatureFlags('user_1');

      expect(flags.corridors.nigeriaNgn).toBe(DEFAULT_FLAGS.corridors.nigeriaNgn);
      expect(flags.experiments.webhookV2).toBe(false);
      expect(cacheMock.get).toHaveBeenCalledWith(CACHE_KEY);
      expect(cacheMock.set).toHaveBeenCalledTimes(1);
      const [key, payload, ttl] = cacheMock.set.mock.calls[0];
      expect(key).toBe(CACHE_KEY);
      expect(ttl).toBe(CACHE_TTL);
      expect(JSON.parse(payload)).toEqual(flags);
    });

    it('returns cached flags without re-resolving when the cache holds valid data', async () => {
      const cached = {
        ...DEFAULT_FLAGS,
        experiments: { ...DEFAULT_FLAGS.experiments, webhookV2: true },
      };
      cacheMock.get.mockResolvedValue(JSON.stringify(cached));

      const flags = await getFeatureFlags();

      expect(flags.experiments.webhookV2).toBe(true);
      expect(cacheMock.set).not.toHaveBeenCalled();
    });

    it('falls back to freshly resolved flags when cached data is corrupt', async () => {
      cacheMock.get.mockResolvedValue('{not valid json');

      const flags = await getFeatureFlags();

      expect(flags.corridors.kenyaKes).toBe(DEFAULT_FLAGS.corridors.kenyaKes);
      expect(cacheMock.set).not.toHaveBeenCalled();
    });

    it('falls back to freshly resolved flags when cached data fails schema validation', async () => {
      cacheMock.get.mockResolvedValue(JSON.stringify({ corridors: 'invalid' }));

      const flags = await getFeatureFlags();

      expect(flags.providers.paycrestV2).toBe(DEFAULT_FLAGS.providers.paycrestV2);
    });

    it('applies development environment overrides when NODE_ENV is development', async () => {
      process.env.NODE_ENV = 'development';

      const flags = await getFeatureFlags();

      expect(flags.experiments.newQuoteEngine).toBe(true);
      expect(flags.experiments.instantSettlement).toBe(true);
      expect(flags.experiments.webhookV2).toBe(true);
    });

    it('applies no environment overrides for an unknown environment', async () => {
      process.env.NODE_ENV = 'production';

      const flags = await getFeatureFlags();

      expect(flags.experiments.newQuoteEngine).toEqual(DEFAULT_FLAGS.experiments.newQuoteEngine);
      expect(flags.experiments.webhookV2).toBe(false);
    });
  });

  describe('overrides', () => {
    it('setFlagOverrides invalidates the flag cache and is reflected in subsequent reads', async () => {
      await setFlagOverrides({
        experiments: { ...DEFAULT_FLAGS.experiments, webhookV2: true },
      });

      expect(cacheMock.flushPattern).toHaveBeenCalledWith('feature-flags:*');

      const flags = await getFeatureFlags();
      expect(flags.experiments.webhookV2).toBe(true);
    });

    it('clearFlagOverrides removes previously set overrides and invalidates the cache', async () => {
      await setFlagOverrides({
        experiments: { ...DEFAULT_FLAGS.experiments, webhookV2: true },
      });
      vi.clearAllMocks();
      cacheMock.get.mockResolvedValue(null);

      await clearFlagOverrides();

      expect(cacheMock.flushPattern).toHaveBeenCalledWith('feature-flags:*');
      const flags = await getFeatureFlags();
      expect(flags.experiments.webhookV2).toBe(false);
    });
  });
});
