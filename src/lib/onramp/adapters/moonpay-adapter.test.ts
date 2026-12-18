/**
 * Tests for MoonpayAdapter and OnrampProviderRegistry (#1667)
 * Cover registry, Moonpay signing, and unsupported currencies.
 * No live network calls — all fetch calls are mocked via vi.stubGlobal.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MoonpayAdapter } from './moonpay-adapter';
import { OnrampProviderRegistry } from './provider-registry';
import type { DepositProviderAdapter, OnrampProviderCapabilities } from './deposit-provider';

// ── Deterministic fixture helpers ─────────────────────────────────────────────

const TEST_API_KEY = 'pk_test_abc123';
const TEST_SECRET_KEY = 'sk_test_xyz789';

function makeFetchMock(body: unknown, ok = true, status = 200): ReturnType<typeof vi.fn> {
  return vi.fn().mockResolvedValue({
    ok,
    status,
    statusText: ok ? 'OK' : 'Bad Request',
    json: vi.fn().mockResolvedValue(body),
  });
}

function makeCapabilities(overrides: Partial<OnrampProviderCapabilities> = {}): OnrampProviderCapabilities {
  return {
    supportedFiatCurrencies: ['USD', 'EUR'],
    supportedDestinationTokens: ['USDC'],
    supportedNetworks: ['stellar'],
    minAmount: 10,
    maxAmount: 10_000,
    instantSettlement: false,
    ...overrides,
  };
}

function makeMockAdapter(caps: OnrampProviderCapabilities = makeCapabilities()): DepositProviderAdapter {
  return {
    getCapabilities: vi.fn(() => caps),
    getHealth: vi.fn().mockResolvedValue({ ok: true, latencyMs: 5 }),
    getQuote: vi.fn(),
    createOrder: vi.fn(),
    getOrderStatus: vi.fn(),
  };
}

// ── MoonpayAdapter tests ───────────────────────────────────────────────────────

describe('MoonpayAdapter (#1667)', () => {
  let adapter: MoonpayAdapter;

  beforeEach(() => {
    adapter = new MoonpayAdapter(TEST_API_KEY, TEST_SECRET_KEY);
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('getCapabilities', () => {
    it('returns a capabilities object with non-empty lists and positive amount bounds', () => {
      const caps = adapter.getCapabilities();

      expect(caps.supportedFiatCurrencies.length).toBeGreaterThan(0);
      expect(caps.supportedDestinationTokens.length).toBeGreaterThan(0);
      expect(caps.supportedNetworks.length).toBeGreaterThan(0);
      expect(caps.minAmount).toBeGreaterThan(0);
      expect(caps.maxAmount).toBeGreaterThan(caps.minAmount);
    });

    it('includes USD in supported fiat currencies', () => {
      const caps = adapter.getCapabilities();
      expect(caps.supportedFiatCurrencies).toContain('USD');
    });

    it('includes USDC in supported destination tokens', () => {
      const caps = adapter.getCapabilities();
      expect(caps.supportedDestinationTokens).toContain('USDC');
    });

    it('includes stellar in supported networks', () => {
      const caps = adapter.getCapabilities();
      expect(caps.supportedNetworks).toContain('stellar');
    });
  });

  describe('getQuote', () => {
    it('returns a valid quote for a supported corridor', async () => {
      vi.stubGlobal(
        'fetch',
        makeFetchMock({
          quoteCurrencyAmount: '9.8',
          baseCurrencyAmount: '100',
        }),
      );

      const quote = await adapter.getQuote({
        fiatAmount: '100',
        fiatCurrency: 'USD',
        destinationToken: 'USDC',
        destinationNetwork: 'stellar',
      });

      expect(typeof quote.destinationAmount).toBe('string');
      expect(typeof quote.rate).toBe('number');
      expect(typeof quote.fee).toBe('string');
      expect(typeof quote.estimatedTime).toBe('number');
      expect(typeof quote.validUntil).toBe('string');
    });

    it('throws when the HTTP response is not ok', async () => {
      vi.stubGlobal('fetch', makeFetchMock({}, false, 400));

      await expect(
        adapter.getQuote({
          fiatAmount: '100',
          fiatCurrency: 'USD',
          destinationToken: 'USDC',
          destinationNetwork: 'stellar',
        }),
      ).rejects.toThrow(/MoonPay quote error/);
    });
  });

  describe('createOrder — signing (Authorization header)', () => {
    it('sends the secret key as a Bearer token in the Authorization header', async () => {
      const fetchMock = makeFetchMock({
        id: 'order_1',
        depositAddress: 'GABCDE',
        walletAddress: 'GABCDE',
      });
      vi.stubGlobal('fetch', fetchMock);

      await adapter.createOrder({
        fiatAmount: '50',
        fiatCurrency: 'USD',
        destinationAmount: '49',
        destinationToken: 'USDC',
        destinationNetwork: 'stellar',
        destinationAddress: 'GBRPYHIL2CI3WHZDTOOQFC6EB4RRRKC3D5NJ5XASFXWF5UCLCJLXIEO',
        reference: 'ref_001',
      });

      const [, options] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect((options.headers as Record<string, string>)['Authorization']).toBe(
        `Bearer ${TEST_SECRET_KEY}`,
      );
    });

    it('returns a pending order with the expected shape', async () => {
      vi.stubGlobal(
        'fetch',
        makeFetchMock({ id: 'order_42', depositAddress: 'GABCDE', walletAddress: 'GABCDE' }),
      );

      const order = await adapter.createOrder({
        fiatAmount: '75',
        fiatCurrency: 'EUR',
        destinationAmount: '74',
        destinationToken: 'USDC',
        destinationNetwork: 'stellar',
        destinationAddress: 'GBRPYHIL2CI3WHZDTOOQFC6EB4RRRKC3D5NJ5XASFXWF5UCLCJLXIEO',
        reference: 'ref_002',
      });

      expect(order.orderId).toBe('order_42');
      expect(order.status).toBe('pending');
      expect(typeof order.depositAddress).toBe('string');
      expect(typeof order.validUntil).toBe('string');
    });

    it('throws when the order HTTP response is not ok', async () => {
      vi.stubGlobal('fetch', makeFetchMock({}, false, 403));

      await expect(
        adapter.createOrder({
          fiatAmount: '50',
          fiatCurrency: 'USD',
          destinationAmount: '49',
          destinationToken: 'USDC',
          destinationNetwork: 'stellar',
          destinationAddress: 'GBRPYHIL2CI3WHZDTOOQFC6EB4RRRKC3D5NJ5XASFXWF5UCLCJLXIEO',
          reference: 'ref_003',
        }),
      ).rejects.toThrow(/MoonPay order error/);
    });
  });

  describe('getOrderStatus — status mapping', () => {
    const statusMap: Array<[string, string]> = [
      ['waitingPayment', 'pending'],
      ['pending', 'pending'],
      ['preparing', 'processing'],
      ['sent', 'completed'],
      ['complete', 'completed'],
      ['failed', 'failed'],
      ['cancelled', 'failed'],
      ['unknown_state', 'pending'],
    ];

    it.each(statusMap)(
      'maps MoonPay status "%s" → normalized status "%s"',
      async (moonpayStatus, expected) => {
        vi.stubGlobal(
          'fetch',
          makeFetchMock({ status: moonpayStatus, transactionHash: null }),
        );

        const result = await adapter.getOrderStatus('order_x');
        expect(result.status).toBe(expected);
      },
    );

    it('passes through a txHash when present', async () => {
      vi.stubGlobal(
        'fetch',
        makeFetchMock({ status: 'complete', cryptoTransactionId: 'txhash_abc' }),
      );

      const result = await adapter.getOrderStatus('order_y');
      expect(result.txHash).toBe('txhash_abc');
    });

    it('throws when the status fetch fails', async () => {
      vi.stubGlobal('fetch', makeFetchMock({}, false, 404));

      await expect(adapter.getOrderStatus('order_missing')).rejects.toThrow(
        /MoonPay status error/,
      );
    });
  });

  describe('getHealth', () => {
    it('returns ok:true when the ping endpoint responds 200', async () => {
      vi.stubGlobal('fetch', makeFetchMock({}));

      const health = await adapter.getHealth();
      expect(health.ok).toBe(true);
      expect(typeof health.latencyMs).toBe('number');
    });

    it('returns ok:false when the ping endpoint fails', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network error')));

      const health = await adapter.getHealth();
      expect(health.ok).toBe(false);
    });
  });

  describe('unsupported currencies', () => {
    it('does not list an obscure currency in supported fiat currencies', () => {
      const caps = adapter.getCapabilities();
      expect(caps.supportedFiatCurrencies).not.toContain('XYZ');
    });

    it('does not list an unsupported token in supported destination tokens', () => {
      const caps = adapter.getCapabilities();
      expect(caps.supportedDestinationTokens).not.toContain('FAKECOIN');
    });
  });
});

// ── OnrampProviderRegistry tests ──────────────────────────────────────────────

describe('OnrampProviderRegistry (#1667)', () => {
  let registry: OnrampProviderRegistry;

  beforeEach(() => {
    registry = new OnrampProviderRegistry();
  });

  it('registers a provider and retrieves it by name', () => {
    const adapter = makeMockAdapter();
    registry.register('moonpay', adapter);
    expect(registry.getProvider('moonpay')).toBe(adapter);
  });

  it('returns undefined for an unregistered provider', () => {
    expect(registry.getProvider('nonexistent')).toBeUndefined();
  });

  it('returns all registered provider names', () => {
    registry.register('alpha', makeMockAdapter());
    registry.register('beta', makeMockAdapter());
    expect(registry.getAllProviders()).toEqual(expect.arrayContaining(['alpha', 'beta']));
  });

  describe('getProvidersForCorridor', () => {
    it('returns providers that support the requested fiat/token corridor', () => {
      const adapter = makeMockAdapter(makeCapabilities({ supportedFiatCurrencies: ['NGN'], supportedDestinationTokens: ['USDC'] }));
      registry.register('ngn-provider', adapter);

      expect(registry.getProvidersForCorridor('NGN', 'USDC')).toContain('ngn-provider');
    });

    it('returns an empty list for a corridor no registered provider supports', () => {
      registry.register('usd-only', makeMockAdapter(makeCapabilities({ supportedFiatCurrencies: ['USD'] })));
      expect(registry.getProvidersForCorridor('XYZ', 'USDC')).toEqual([]);
    });

    it('does not include a provider that lacks the destination token even if fiat matches', () => {
      const adapter = makeMockAdapter(makeCapabilities({
        supportedFiatCurrencies: ['USD'],
        supportedDestinationTokens: ['USDT'],
      }));
      registry.register('usdt-only', adapter);

      expect(registry.getProvidersForCorridor('USD', 'USDC')).not.toContain('usdt-only');
    });

    it('respects explicit route priority ordering', () => {
      registry.register('low', makeMockAdapter(makeCapabilities({ supportedFiatCurrencies: ['USD'] })));
      registry.register('high', makeMockAdapter(makeCapabilities({ supportedFiatCurrencies: ['USD'] })));
      registry.configureRoutes([
        { fiatCurrency: 'USD', destinationToken: 'USDC', provider: 'low', priority: 2 },
        { fiatCurrency: 'USD', destinationToken: 'USDC', provider: 'high', priority: 1 },
      ]);

      const providers = registry.getProvidersForCorridor('USD', 'USDC');
      expect(providers.indexOf('high')).toBeLessThan(providers.indexOf('low'));
    });
  });

  describe('unsupported currencies', () => {
    it('returns an empty list when querying a currency no provider supports', () => {
      registry.register('p1', makeMockAdapter(makeCapabilities({ supportedFiatCurrencies: ['USD'] })));
      expect(registry.getProvidersForCorridor('MXN', 'USDC')).toEqual([]);
    });

    it('returns an empty list when querying a token no provider supports', () => {
      registry.register('p2', makeMockAdapter(makeCapabilities({ supportedDestinationTokens: ['USDT'] })));
      expect(registry.getProvidersForCorridor('USD', 'BTC')).toEqual([]);
    });
  });

  describe('checkHealth', () => {
    it('returns ok:false for a provider that is not registered', async () => {
      const result = await registry.checkHealth('ghost');
      expect(result.ok).toBe(false);
      expect(result.latencyMs).toBe(0);
    });

    it('returns the health from the adapter for a registered provider', async () => {
      const adapter = makeMockAdapter();
      registry.register('healthy', adapter);

      const result = await registry.checkHealth('healthy');
      expect(result.ok).toBe(true);
    });

    it('returns ok:false when the adapter health check throws', async () => {
      const adapter = makeMockAdapter();
      (adapter.getHealth as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('down'));
      registry.register('unhealthy', adapter);

      const result = await registry.checkHealth('unhealthy');
      expect(result.ok).toBe(false);
    });
  });

  describe('getCapabilities', () => {
    it('returns the capabilities for a registered provider', () => {
      const caps = makeCapabilities({ supportedFiatCurrencies: ['KES'] });
      registry.register('kes-provider', makeMockAdapter(caps));
      expect(registry.getCapabilities('kes-provider')).toEqual(caps);
    });

    it('returns undefined for an unregistered provider', () => {
      expect(registry.getCapabilities('ghost')).toBeUndefined();
    });
  });
});
