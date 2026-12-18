import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { handleWebhook, nonceKeys, query } = vi.hoisted(() => ({
  handleWebhook: vi.fn().mockResolvedValue(undefined),
  nonceKeys: new Set<string>(),
  query: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));
vi.mock('@/lib/db/client', () => ({ pool: { query } }));
vi.mock('@/lib/onramp', () => ({
  onrampProviderRegistry: { getProvider: (name: string) => name === 'moonpay' ? {} : undefined },
}));
vi.mock('@/lib/di', () => ({
  globalContainer: { resolve: vi.fn().mockResolvedValue({ handleWebhook }) },
  SERVICE_KEYS: { ONRAMP_SERVICE: 'ONRAMP_SERVICE' },
}));
vi.mock('@/lib/error-handler', () => ({
  ErrorHandler: {
    validation: (message: string) => Response.json({ error: message }, { status: 400 }),
    unauthorized: (message: string) => Response.json({ error: message }, { status: 401 }),
    serverError: (error: unknown) => Response.json({ error: String(error) }, { status: 500 }),
    handle: () => Response.json({ error: 'server error' }, { status: 500 }),
  },
}));

import { POST } from './route';

const secret = 'provider-test-secret';
const rawBody = '{ "event": "order.completed", "orderId": "order-1" }';

function request(body: string, signature: string, timestamp: number, nonce: string): Request {
  return new Request('http://localhost/api/onramp/webhooks/provider', {
    method: 'POST',
    headers: {
      'X-Provider': 'moonpay',
      'X-Provider-Signature': signature,
      'X-Provider-Timestamp': String(timestamp),
      'X-Provider-Nonce': nonce,
    },
    body,
  });
}

function sign(body: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

describe('on-ramp provider webhook security (#1631)', () => {
  beforeEach(() => {
    process.env.ONRAMP_MOONPAY_WEBHOOK_SECRET = secret;
    handleWebhook.mockClear();
    nonceKeys.clear();
    query.mockReset().mockImplementation(async (sql: string, values?: string[]) => {
      if (sql.startsWith('SELECT')) return { rows: nonceKeys.has(values?.[0] ?? '') ? [{ 1: 1 }] : [] };
      if (sql.startsWith('INSERT') && values) nonceKeys.add(values[0]);
      return { rows: [] };
    });
  });

  it('verifies the exact raw request body before processing', async () => {
    const response = await POST(request(rawBody, sign(rawBody), Date.now(), 'raw-body'));
    expect(response.status).toBe(200);
    expect(handleWebhook).toHaveBeenCalledWith(JSON.parse(rawBody));
  });

  it('rejects a body changed after it was signed', async () => {
    const altered = rawBody.replace('order-1', 'order-2');
    const response = await POST(request(altered, sign(rawBody), Date.now(), 'forged'));
    expect(response.status).toBe(401);
    expect(handleWebhook).not.toHaveBeenCalled();
  });

  it('rejects an expired signed event', async () => {
    const response = await POST(request(rawBody, sign(rawBody), Date.now() - 10 * 60_000, 'old'));
    expect(response.status).toBe(401);
    expect(handleWebhook).not.toHaveBeenCalled();
  });

  it('rejects replay of a successfully processed event', async () => {
    const first = await POST(request(rawBody, sign(rawBody), Date.now(), 'replayed'));
    const second = await POST(request(rawBody, sign(rawBody), Date.now(), 'replayed'));
    expect(first.status).toBe(200);
    expect(second.status).toBe(401);
    expect(handleWebhook).toHaveBeenCalledTimes(1);
  });
});
