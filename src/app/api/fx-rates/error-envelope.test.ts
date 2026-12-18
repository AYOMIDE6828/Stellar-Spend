import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError, createErrorResponse, ERROR_CODES } from '@/lib/middleware';

const { getRates } = vi.hoisted(() => ({ getRates: vi.fn() }));
vi.mock('@/lib/services', () => ({ fxRateService: { getRates } }));

async function expectEnvelope(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  const body = await response.json();
  expect(body).toEqual({
    error: expect.objectContaining({ code, message: expect.any(String) }),
    timestamp: expect.any(String),
    requestId: expect.any(String),
  });
  expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
  expect(body.requestId.length).toBeGreaterThan(0);
}

describe('standard API error envelope (#1615)', () => {
  afterEach(() => vi.clearAllMocks());

  it('maps a typed validation error and its details', async () => {
    const [response] = createErrorResponse(
      new AppError(ERROR_CODES.INVALID_INPUT, 'Invalid amount', { field: 'amount' }),
      'req-1615',
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { code: ERROR_CODES.INVALID_INPUT, message: 'Invalid amount', details: { field: 'amount' } },
      timestamp: expect.any(String),
      requestId: 'req-1615',
    });
  });

  it('returns the standard envelope when FX rates are unavailable', async () => {
    getRates.mockResolvedValueOnce([]);
    const { GET } = await import('./route');
    await expectEnvelope(await GET(), 500, ERROR_CODES.EXTERNAL_SERVICE_ERROR);
  });

  it('returns the standard envelope when the FX service throws', async () => {
    getRates.mockRejectedValueOnce(new Error('provider secret'));
    const { GET } = await import('./route');
    const response = await GET();
    expect(JSON.stringify(await response.clone().json())).not.toContain('provider secret');
    await expectEnvelope(response, 500, ERROR_CODES.INTERNAL_ERROR);
  });
});
