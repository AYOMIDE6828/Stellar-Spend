import { describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { composeMiddleware } from './compose';

const request = () => new NextRequest('http://localhost/api/v1/offramp/quote');

describe('composeMiddleware (#1616)', () => {
  it('passes the same request through auth, rate limiting, validation, and the handler', async () => {
    const calls: string[] = [];
    const req = request();
    const guard = (name: string) =>
      vi.fn((next: (request: NextRequest) => Promise<NextResponse>) => async (received: NextRequest) => {
        expect(received).toBe(req);
        calls.push(name);
        return next(received);
      });
    const auth = guard('auth');
    const rateLimit = guard('rate limit');
    const validate = guard('validation');
    const handler = vi.fn(async () => {
      calls.push('handler');
      return NextResponse.json({ ok: true });
    });

    const response = await composeMiddleware(auth, rateLimit, validate)(handler)(req);

    expect(response.status).toBe(200);
    expect(calls).toEqual(['auth', 'rate limit', 'validation', 'handler']);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it.each([401, 429, 400])('stops at a guard returning %i', async (status) => {
    const downstream = vi.fn(async () => NextResponse.json({ ok: true }));
    const blocked = NextResponse.json({ error: 'blocked' }, { status });
    const wrapper = vi.fn(() => async () => blocked);

    const response = await composeMiddleware(wrapper)(downstream)(request());

    expect(response).toBe(blocked);
    expect(downstream).not.toHaveBeenCalled();
  });

  it('leaves a handler usable when no middleware is supplied', async () => {
    const handler = vi.fn(async () => NextResponse.json({ ok: true }));
    const response = await composeMiddleware()(handler)(request());
    expect(response.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
