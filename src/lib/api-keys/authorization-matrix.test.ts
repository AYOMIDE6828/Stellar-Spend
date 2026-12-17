import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import type { ApiKeyRecord } from './types';

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  rateLimit: vi.fn(),
  recordUsage: vi.fn(),
}));

vi.mock('@/lib/api-keys/service', () => ({
  authenticateApiKey: mocks.authenticate,
  checkApiKeyRateLimit: mocks.rateLimit,
  recordApiKeyUsage: mocks.recordUsage,
}));
vi.mock('@/lib/offramp/utils/rate-limiter', () => ({ getClientIp: () => '127.0.0.1' }));

import { withApiKeyAuth } from './auth';

const key = (scopes: ApiKeyRecord['scopes']): ApiKeyRecord => ({
  id: 'key_1',
  name: 'test',
  keyPrefix: 'test',
  status: 'active',
  scopes,
  rateLimitMaxRequests: 10,
  rateLimitWindowMs: 60_000,
  usageCount: 0,
  createdAt: 1,
  updatedAt: 1,
});

function request(method: string, path: string, credential = 'x-api-key') {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { [credential]: credential === 'authorization' ? 'Bearer valid-key' : 'valid-key' },
  });
}

describe('API key authorization matrix (#1619)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rateLimit.mockReturnValue({ allowed: true });
  });

  it.each([
    ['GET', '/api/v1/offramp/quote', ['read:quotes']],
    ['POST', '/api/v1/offramp/paycrest/order', ['write:payouts']],
    ['GET', '/api/transactions', ['read:transactions']],
    ['POST', '/api/transactions', ['write:transactions']],
  ] as const)('allows %s %s with its required scope', async (method, path, scopes) => {
    mocks.authenticate.mockResolvedValue(key([...scopes]));
    const handler = vi.fn(async () => NextResponse.json({ ok: true }));

    const response = await withApiKeyAuth(request(method, path), handler);

    expect(response.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(mocks.recordUsage).toHaveBeenCalledWith(
      expect.objectContaining({ apiKeyId: 'key_1', statusCode: 200, limited: false }),
    );
  });

  it('denies a read-only key on a write route before calling the handler', async () => {
    mocks.authenticate.mockResolvedValue(key(['read:transactions']));
    const handler = vi.fn(async () => NextResponse.json({ ok: true }));

    const response = await withApiKeyAuth(request('POST', '/api/transactions'), handler);

    expect(response.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
    expect(mocks.recordUsage).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 403, metadata: { reason: 'insufficient_scope' } }),
    );
  });

  it('treats a Bearer API key and x-api-key identically', async () => {
    mocks.authenticate.mockResolvedValue(key(['read:quotes']));
    const handler = vi.fn(async () => NextResponse.json({ ok: true }));

    const headerResponse = await withApiKeyAuth(request('GET', '/api/v1/offramp/quote'), handler);
    const bearerResponse = await withApiKeyAuth(
      request('GET', '/api/v1/offramp/quote', 'authorization'),
      handler,
    );

    expect([headerResponse.status, bearerResponse.status]).toEqual([200, 200]);
    expect(mocks.authenticate).toHaveBeenNthCalledWith(1, 'valid-key');
    expect(mocks.authenticate).toHaveBeenNthCalledWith(2, 'valid-key');
  });
});
