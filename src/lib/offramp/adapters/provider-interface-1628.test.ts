import { describe, expect, it, vi } from 'vitest';
import { BridgeProviderRegistry } from './provider-registry';
import type { BridgeProviderAdapter } from './bridge-provider';
import type { PayoutProviderAdapter } from './payout-provider';

const bridge = (): BridgeProviderAdapter => ({
  getQuote: vi.fn(),
  buildSendTx: vi.fn(),
  getTransferStatus: vi.fn().mockResolvedValue({ status: 'pending' }),
  getAverageTransferTime: vi.fn().mockReturnValue(1000),
  getHealth: vi.fn().mockResolvedValue({ ok: true, latencyMs: 1 }),
});

const payout = (): PayoutProviderAdapter => ({
  getCurrencies: vi.fn().mockResolvedValue([{ code: 'NGN', name: 'Naira', symbol: '₦' }]),
  getInstitutions: vi.fn(),
  verifyAccount: vi.fn(),
  getRate: vi.fn(),
  createOrder: vi.fn(),
  getOrderStatus: vi.fn(),
  getHealth: vi.fn().mockResolvedValue({ ok: true, latencyMs: 1 }),
});

describe('off-ramp provider plugs (#1628)', () => {
  it('accepts mock bridge and payout adapters and checks both through the registry', async () => {
    const registry = new BridgeProviderRegistry();
    const mockBridge = bridge();
    const mockPayout = payout();
    registry.registerBridge('bridge-a', mockBridge);
    registry.registerPayout('payout-a', mockPayout);

    expect(registry.getBridge('bridge-a')).toBe(mockBridge);
    expect(registry.getPayout('payout-a')).toBe(mockPayout);
    expect(await registry.checkAllHealth()).toMatchObject({
      'bridge:bridge-a': { ok: true },
      'payout:payout-a': { ok: true },
    });
    expect(mockBridge.getTransferStatus).toHaveBeenCalledWith('test-id');
    expect(mockPayout.getCurrencies).toHaveBeenCalledOnce();
  });

  it('routes to a healthy mock provider when a higher priority provider fails', async () => {
    const registry = new BridgeProviderRegistry();
    const failed = bridge();
    vi.mocked(failed.getTransferStatus).mockRejectedValue(new Error('provider unavailable'));
    registry.registerBridge('failed', failed);
    registry.registerBridge('healthy', bridge());
    registry.configureRoutes([
      { corridor: 'USD-NGN', sourceChain: 'Stellar', destinationChain: 'Base', token: 'USDC', fiatCurrency: 'NGN', bridgeProvider: 'failed', priority: 1 },
      { corridor: 'USD-NGN', sourceChain: 'Stellar', destinationChain: 'Base', token: 'USDC', fiatCurrency: 'NGN', bridgeProvider: 'healthy', priority: 2 },
    ]);

    await registry.checkAllHealth();
    expect(registry.getEligibleBridges('USD-NGN')).toEqual(['healthy']);
  });
});
