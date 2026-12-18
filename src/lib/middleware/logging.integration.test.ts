import { NextRequest, NextResponse } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../logger';
import { createLoggingMiddleware } from './logging';

vi.mock('../performance', () => ({ recordApiTiming: vi.fn() }));

describe('structured request logs', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each([
    [200, 'info'],
    [403, 'warn'],
    [503, 'error'],
  ] as const)('correlates a %i response with sanitized JSON output', (status, level) => {
    vi.stubEnv('LOG_LEVEL', 'info');
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const request = new NextRequest('https://example.test/api/payouts?email=buyer@example.test', {
      headers: { 'x-request-id': 'req-payout', authorization: 'Bearer synthetic-credential' },
    });
    const response = createLoggingMiddleware()(request, new NextResponse(null, { status }), 42);
    const requestId = response.headers.get('x-request-id');
    expect(requestId).toBe('req-payout');

    logger.withContext({ requestId }).info('payout.details', {
      beneficiaries: [
        {
          accountNumber: '123456789012',
          privateKey: 'synthetic-private-value',
          accountName: 'Example Buyer',
          note: 'Contact buyer@example.test',
          currency: 'USD',
        },
      ],
    });

    expect(write).toHaveBeenCalledTimes(2);
    const lines = write.mock.calls.map(([chunk]) => String(chunk));
    for (const line of lines) {
      expect(line).toMatch(/^[^\n]+\n$/);
      expect(line).not.toMatch(/buyer@example\.test|123456789012|synthetic-|Example Buyer/);
    }
    expect(JSON.parse(lines[0])).toMatchObject({
      event: 'http.request',
      requestId,
      level,
      status,
      path: '/api/payouts',
      durationMs: 42,
    });
    expect(JSON.parse(lines[1])).toMatchObject({
      event: 'payout.details',
      requestId,
      beneficiaries: [
        {
          accountNumber: expect.stringMatching(/^\[.+\]$/),
          privateKey: '[REDACTED]',
          accountName: '[REDACTED]',
          note: 'Contact [EMAIL]',
          currency: 'USD',
        },
      ],
    });
  });
});
