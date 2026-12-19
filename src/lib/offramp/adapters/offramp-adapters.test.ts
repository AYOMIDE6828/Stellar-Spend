/**
 * Tests for off-ramp adapters (#1666)
 * Cover status mapping, timeouts, errors, and the PayoutProviderAdapter contract.
 * No live network calls — HttpClient is mocked.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mock HttpClient before any adapter import ─────────────────────────────────

const httpGet = vi.fn();
const httpPost = vi.fn();

vi.mock('../../clients/http-client', () => ({
  HttpClient: class {
    get = httpGet;
    post = httpPost;
  },
}));

import { PaycrestAdapter } from './paycrest-adapter';
import type { PayoutProviderAdapter } from './payout-provider';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const TEST_KEY = 'test-api-key';

const NGN_CURRENCIES = [{ code: 'NGN', name: 'Naira', symbol: '₦' }];
const NGN_INSTITUTIONS = [{ code: 'ACCESS', name: 'Access Bank' }];

// ── Status mapping ────────────────────────────────────────────────────────────

describe('PaycrestAdapter — status mapping (#1666)', () => {
  let adapter: PaycrestAdapter;

  beforeEach(() => {
    adapter = new PaycrestAdapter(TEST_KEY);
    vi.clearAllMocks();
  });

  const statusCases: Array<[string, string]> = [
    ['payment_order.pending', 'pending'],
    ['payment_order.validated', 'validated'],
    ['payment_order.settled', 'settled'],
    ['payment_order.refunded', 'refunded'],
    ['payment_order.expired', 'expired'],
  ];

  it.each(statusCases)(
    'getOrderStatus maps "%s" → PayoutStatus "%s"',
    async (rawStatus, expected) => {
      httpGet.mockResolvedValueOnce({ status: rawStatus, id: 'ord_1' });

      const result = await adapter.getOrderStatus('ord_1');
      expect(result.status).toBe(expected);
      expect(result.id).toBe('ord_1');
    },
  );

  it('falls back to "pending" for an unrecognised status string', async () => {
    httpGet.mockResolvedValueOnce({ status: 'payment_order.unknown_state', id: 'ord_2' });

    const result = await adapter.getOrderStatus('ord_2');
    expect(result.status).toBe('pending');
  });
});

// ── Error propagation ─────────────────────────────────────────────────────────

describe('PaycrestAdapter — error handling (#1666)', () => {
  let adapter: PaycrestAdapter;

  beforeEach(() => {
    adapter = new PaycrestAdapter(TEST_KEY);
    vi.clearAllMocks();
  });

  it('propagates an error from getOrderStatus when the HTTP call rejects', async () => {
    httpGet.mockRejectedValueOnce(new Error('Network failure'));

    await expect(adapter.getOrderStatus('ord_err')).rejects.toThrow('Network failure');
  });

  it('propagates an error from createOrder when the HTTP call rejects', async () => {
    httpPost.mockRejectedValueOnce(new Error('500 Internal Server Error'));

    await expect(
      adapter.createOrder({
        amount: '100',
        currency: 'NGN',
        recipient: { accountNumber: '1234', bankCode: '044', name: 'Doe' },
      } as Parameters<PaycrestAdapter['createOrder']>[0]),
    ).rejects.toThrow('500 Internal Server Error');
  });

  it('returns an empty string from verifyAccount instead of throwing when the call rejects', async () => {
    httpPost.mockRejectedValueOnce(new Error('timeout'));

    const result = await adapter.verifyAccount('ACCESS', '1234567890');
    expect(result).toBe('');
  });

  it('propagates an error from getRate when the response is not a finite number', async () => {
    httpGet.mockResolvedValueOnce({ data: 'not-a-number' });

    await expect(adapter.getRate('USDC', '10', 'NGN')).rejects.toThrow(/Invalid rate/);
  });
});

// ── Timeout / latency captured in getHealth ───────────────────────────────────

describe('PaycrestAdapter — getHealth timeout behaviour (#1666)', () => {
  let adapter: PaycrestAdapter;

  beforeEach(() => {
    adapter = new PaycrestAdapter(TEST_KEY);
    vi.clearAllMocks();
  });

  it('reports ok:true and a numeric latency when the health call succeeds', async () => {
    httpGet.mockResolvedValueOnce(NGN_CURRENCIES);

    const health = await adapter.getHealth();

    expect(health.ok).toBe(true);
    expect(typeof health.latencyMs).toBe('number');
    expect(health.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('reports ok:false and captures the error message when the health call rejects', async () => {
    httpGet.mockRejectedValueOnce(new Error('service unavailable'));

    const health = await adapter.getHealth();

    expect(health.ok).toBe(false);
    expect(typeof health.latencyMs).toBe('number');
    expect(health.error).toContain('service unavailable');
  });
});

// ── PayoutProviderAdapter interface contract ──────────────────────────────────

describe('PayoutProviderAdapter contract — PaycrestAdapter satisfies it (#1666)', () => {
  const REQUIRED_METHODS: Array<keyof PayoutProviderAdapter> = [
    'getCurrencies',
    'getInstitutions',
    'verifyAccount',
    'getRate',
    'createOrder',
    'getOrderStatus',
    'getHealth',
  ];

  let adapter: PayoutProviderAdapter;

  beforeEach(() => {
    vi.clearAllMocks();
    adapter = new PaycrestAdapter(TEST_KEY);
  });

  it('exposes every method required by the PayoutProviderAdapter interface', () => {
    for (const method of REQUIRED_METHODS) {
      expect(typeof (adapter as unknown as Record<string, unknown>)[method]).toBe('function');
    }
  });

  it('getCurrencies resolves to an array with the expected shape', async () => {
    httpGet.mockResolvedValueOnce(NGN_CURRENCIES);

    const currencies = await adapter.getCurrencies();

    expect(Array.isArray(currencies)).toBe(true);
    for (const c of currencies) {
      expect(typeof c.code).toBe('string');
      expect(typeof c.name).toBe('string');
      expect(typeof c.symbol).toBe('string');
    }
  });

  it('getInstitutions resolves to an array with code/name fields', async () => {
    httpGet.mockResolvedValueOnce(NGN_INSTITUTIONS);

    const institutions = await adapter.getInstitutions('NGN');

    expect(Array.isArray(institutions)).toBe(true);
    for (const inst of institutions) {
      expect(typeof inst.code).toBe('string');
      expect(typeof inst.name).toBe('string');
    }
  });

  it('getRate resolves to a finite positive number', async () => {
    httpGet.mockResolvedValueOnce({ data: '1550.5' });

    const rate = await adapter.getRate('USDC', '10', 'NGN');

    expect(isFinite(rate)).toBe(true);
    expect(rate).toBeGreaterThan(0);
  });

  it('getOrderStatus returns a typed { status, id } result', async () => {
    httpGet.mockResolvedValueOnce({ status: 'payment_order.settled', id: 'ord_settled' });

    const result = await adapter.getOrderStatus('ord_settled');

    expect(typeof result.status).toBe('string');
    expect(typeof result.id).toBe('string');
  });

  it('getHealth returns a { ok: boolean, latencyMs: number } result', async () => {
    httpGet.mockResolvedValueOnce(NGN_CURRENCIES);

    const health = await adapter.getHealth();

    expect(typeof health.ok).toBe('boolean');
    expect(typeof health.latencyMs).toBe('number');
  });
});
