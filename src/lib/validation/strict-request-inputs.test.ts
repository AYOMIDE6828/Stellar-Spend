import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { validateBody, validateParams, validateQuery } from './validate-request';

const schema = z.object({ amount: z.coerce.number().positive() });

function bodyRequest(body: string) {
  return new NextRequest('http://localhost/api/payments', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });
}

describe('strict request input validation (#1617)', () => {
  it('rejects unknown JSON fields with a 400 and a field error', async () => {
    const result = await validateBody(bodyRequest('{"amount":10,"unexpected":true}'), schema);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.response.status).toBe(400);
      expect(await result.response.json()).toEqual(
        expect.objectContaining({ error: 'validation_error' }),
      );
    }
  });

  it('rejects malformed JSON and invalid field values consistently', async () => {
    for (const body of ['{bad json', '{"amount":-1}']) {
      const result = await validateBody(bodyRequest(body), schema);
      expect(result.success).toBe(false);
      if (!result.success) expect(result.response.status).toBe(400);
    }
  });

  it('rejects unknown query fields with a 400', () => {
    const request = new NextRequest('http://localhost/api/payments?amount=10&unexpected=1');
    const result = validateQuery(request, schema);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.response.status).toBe(400);
  });

  it('rejects unknown dynamic route parameters with a 400', () => {
    const result = validateParams({ amount: 10, unexpected: 'value' }, schema);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.response.status).toBe(400);
  });

  it('preserves parsed data for a valid request', async () => {
    const result = await validateBody(bodyRequest('{"amount":10}'), schema);
    expect(result).toEqual({ success: true, data: { amount: 10 } });
  });
});
