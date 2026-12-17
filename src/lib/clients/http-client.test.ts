import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiRequest, MockApiError } = vi.hoisted(() => ({
  apiRequest: vi.fn(),
  MockApiError: class extends Error {
    constructor(message: string, public status: number) {
      super(message);
    }
  },
}));
vi.mock('../api/client', () => ({
  apiRequest,
  ApiError: MockApiError,
}));

import { CircuitOpenError, HttpClient, HttpClientError } from './http-client';

describe('HTTP client resilience (#1630)', () => {
  beforeEach(() => {
    apiRequest.mockReset();
  });

  it('forwards the configured timeout on every request', async () => {
    apiRequest.mockResolvedValue({ ok: true });
    const client = new HttpClient({ baseUrl: 'https://provider.example', timeout: 250, retries: 0 });

    await client.get('/rates');

    expect(apiRequest).toHaveBeenCalledWith(
      'https://provider.example/rates',
      expect.objectContaining({ method: 'GET', timeout: 250 }),
    );
  });

  it('retries an idempotent GET after a transient upstream failure', async () => {
    apiRequest.mockRejectedValueOnce(new MockApiError('Unavailable', 503)).mockResolvedValue({ rate: 1 });
    const client = new HttpClient({ retries: 1, retryDelay: 0 });

    await expect(client.get('/rates')).resolves.toEqual({ rate: 1 });
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });

  it.each(['POST', 'PATCH', 'DELETE'])('does not retry a %s after a network failure', async (method) => {
    apiRequest.mockRejectedValue(new Error('connection lost'));
    const client = new HttpClient({ retries: 2, retryDelay: 0 });

    await expect(client.request('/orders', { method })).rejects.toBeInstanceOf(HttpClientError);
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });

  it('does not retry a permanent client error', async () => {
    apiRequest.mockRejectedValue(new MockApiError('Bad request', 400));
    const client = new HttpClient({ retries: 3, retryDelay: 0 });

    await expect(client.get('/rates')).rejects.toMatchObject({ status: 400 });
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });

  it('opens the circuit after repeated failures and avoids another external call', async () => {
    apiRequest.mockRejectedValue(new MockApiError('Unavailable', 503));
    const client = new HttpClient({ retries: 0, circuitBreakerThreshold: 2 });

    await expect(client.get('/rates')).rejects.toBeInstanceOf(HttpClientError);
    await expect(client.get('/rates')).rejects.toBeInstanceOf(HttpClientError);
    await expect(client.get('/rates')).rejects.toBeInstanceOf(CircuitOpenError);
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });

  it('adds jitter to retry delays so concurrent failures do not retry together', async () => {
    apiRequest.mockRejectedValue(new MockApiError('Unavailable', 503));
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(1);
    try {
      const client = new HttpClient({ retries: 2, retryDelay: 1, backoffMultiplier: 1 });
      await expect(client.get('/rates')).rejects.toBeInstanceOf(HttpClientError);
      const delays = timeoutSpy.mock.calls.map((call) => call[1]).filter((delay) => typeof delay === 'number');
      expect(delays).toHaveLength(2);
      expect(delays[0]).not.toBe(delays[1]);
    } finally {
      timeoutSpy.mockRestore();
      randomSpy.mockRestore();
    }
  });
});
