import { describe, expect, it, vi } from 'vitest';
import { OnrampProviderRegistry } from './provider-registry';
import type { DepositProviderAdapter, OnrampProviderCapabilities } from './deposit-provider';

const capabilities: OnrampProviderCapabilities = {
  supportedFiatCurrencies: ['USD'],
  supportedDestinationTokens: ['USDC'],
  supportedNetworks: ['stellar'],
  minAmount: 10,
  maxAmount: 1000,
  instantSettlement: false,
};

function adapter(caps: OnrampProviderCapabilities = capabilities): DepositProviderAdapter {
  return {
    getCapabilities: vi.fn(() => caps),
    getHealth: vi.fn().mockResolvedValue({ ok: true, latencyMs: 5 }),
    getQuote: vi.fn(),
    createOrder: vi.fn(),
    getOrderStatus: vi.fn(),
  };
}

describe('on-ramp provider registry (#1629)', () => {
  it('discovers a new provider from its single registered adapter', () => {
    const registry = new OnrampProviderRegistry();
    const provider = adapter();
    registry.register('new-provider', provider);

    expect(registry.getProvider('new-provider')).toBe(provider);
    expect(registry.getProvidersForCorridor('USD', 'USDC')).toEqual(['new-provider']);
    expect(registry.getProvidersForCorridor('EUR', 'USDC')).toEqual([]);
  });

  it.each([
    { ...capabilities, supportedFiatCurrencies: [] },
    { ...capabilities, supportedDestinationTokens: [] },
    { ...capabilities, supportedNetworks: [] },
    { ...capabilities, minAmount: -1 },
    { ...capabilities, minAmount: 1001 },
  ])('rejects invalid capabilities when registering an adapter: %j', (caps) => {
    const registry = new OnrampProviderRegistry();
    expect(() => registry.register('invalid', adapter(caps))).toThrow();
    expect(registry.getProvider('invalid')).toBeUndefined();
  });

  it('does not route through a provider lacking corridor capability', () => {
    const registry = new OnrampProviderRegistry();
    registry.register('usd-only', adapter());
    registry.configureRoutes([
      { provider: 'usd-only', fiatCurrency: 'EUR', destinationToken: 'USDC', priority: 1 },
    ]);

    expect(registry.getProvidersForCorridor('EUR', 'USDC')).toEqual([]);
  });
});
