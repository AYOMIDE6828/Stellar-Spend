import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const { connect, query } = vi.hoisted(() => ({ connect: vi.fn(), query: vi.fn() }));
vi.mock('@/lib/db/client', () => ({ pool: { connect, query } }));

import { buildRequestHash, withIdempotency } from './idempotency';

const path = '/api/offramp/execute-payout';
function request(key?: string) {
  return new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: key ? { 'Idempotency-Key': key } : {},
    body: JSON.stringify({ amount: '10.00' }),
  });
}

describe('money-moving idempotency (#1627)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('rejects a missing key before calling the payment handler or database', async () => {
    const handler = vi.fn().mockResolvedValue(NextResponse.json({ id: 'payout-1' }));
    const response = await withIdempotency(request(), handler, { required: true });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Idempotency-Key header is required for this request' });
    expect(handler).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('does not submit a retry while the first request is still processing', async () => {
    const clientQuery = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('FROM idempotency_keys')) {
        return { rows: [{
          idempotency_key: 'same-key',
          method: 'POST',
          path,
          request_hash: buildRequestHash('POST', path, JSON.stringify({ amount: '10.00' })),
          status: 'processing',
          status_code: null,
          response_body: null,
          response_headers: null,
          locked_until: Date.now() + 60_000,
          expires_at: Date.now() + 60_000,
        }] };
      }
      return { rows: [] };
    });
    connect.mockResolvedValue({ query: clientQuery, release: vi.fn() });
    const handler = vi.fn().mockResolvedValue(NextResponse.json({ id: 'payout-2' }));

    const response = await withIdempotency(request('same-key'), handler, { required: true });

    expect(response.status).toBe(409);
    expect(response.headers.get('Idempotency-Status')).toBe('conflict');
    expect(handler).not.toHaveBeenCalled();
    expect(clientQuery.mock.calls.map(([sql]) => sql)).not.toContain('COMMIT');
  });
});
