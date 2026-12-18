/**
 * Rate limit isolation, 429 contract and shared-store behaviour (#1636).
 *
 * Covers per-client, per-route and per-auth-state counters plus the 429
 * response contract (Retry-After header matches the body). Cross-instance
 * limits require a shared (Redis) store, which is not implemented yet and is
 * recorded below as pending.
 */

import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import {
  publicApiRateLimitMiddleware,
  PUBLIC_API_RATE_LIMITS,
} from './public-api-rate-limit.middleware';

const LOGIN = '/api/auth/login';
const QUOTE = '/api/offramp/quote';
const LOGIN_LIMIT = PUBLIC_API_RATE_LIMITS[LOGIN]!;

function requestFor(path: string, ip: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`https://api.example.com${path}`, {
    headers: { 'x-forwarded-for': ip, ...headers },
  });
}

async function exhaust(path: string, ip: string, maxRequests: number) {
  for (let i = 0; i < maxRequests; i++) {
    await publicApiRateLimitMiddleware(requestFor(path, ip));
  }
}

describe('public API rate limit isolation (#1636)', () => {
  it('counts each client IP independently on the same route', async () => {
    await exhaust(LOGIN, '203.0.113.10', LOGIN_LIMIT.maxRequests);

    const blocked = await publicApiRateLimitMiddleware(requestFor(LOGIN, '203.0.113.10'));
    const otherClient = await publicApiRateLimitMiddleware(requestFor(LOGIN, '203.0.113.11'));

    expect(blocked?.status).toBe(429);
    expect(otherClient).toBeNull();
  });

  it('counts each route independently for the same client', async () => {
    await exhaust(LOGIN, '203.0.113.20', LOGIN_LIMIT.maxRequests);

    const sameClientOtherRoute = await publicApiRateLimitMiddleware(
      requestFor(QUOTE, '203.0.113.20'),
    );

    expect(sameClientOtherRoute).toBeNull();
  });

  it('keeps authenticated and anonymous counters separate for the same IP', async () => {
    await exhaust(LOGIN, '203.0.113.30', LOGIN_LIMIT.maxRequests);

    const anonymous = await publicApiRateLimitMiddleware(requestFor(LOGIN, '203.0.113.30'), false);
    const authenticated = await publicApiRateLimitMiddleware(
      requestFor(LOGIN, '203.0.113.30', { 'x-account-id': 'acct-1' }),
      true,
    );

    expect(anonymous?.status).toBe(429);
    expect(authenticated).toBeNull();
  });

  it('identifies authenticated clients by account id rather than IP', async () => {
    const accountHeaders = { 'x-account-id': 'acct-shared' };
    for (let i = 0; i < LOGIN_LIMIT.maxRequests; i++) {
      await publicApiRateLimitMiddleware(
        requestFor(LOGIN, `198.51.100.${i + 1}`, accountHeaders),
        true,
      );
    }

    const blocked = await publicApiRateLimitMiddleware(
      requestFor(LOGIN, '198.51.100.250', accountHeaders),
      true,
    );

    expect(blocked?.status).toBe(429);
  });

  it('returns no limit response for routes without a configured limit', async () => {
    const result = await publicApiRateLimitMiddleware(
      requestFor('/api/not-rate-limited', '203.0.113.40'),
    );

    expect(result).toBeNull();
  });

  describe('429 response contract', () => {
    it('sets Retry-After to the window length in seconds', async () => {
      await exhaust(LOGIN, '203.0.113.50', LOGIN_LIMIT.maxRequests);

      const blocked = await publicApiRateLimitMiddleware(requestFor(LOGIN, '203.0.113.50'));

      expect(blocked!.headers.get('Retry-After')).toBe(
        String(Math.ceil(LOGIN_LIMIT.windowMs / 1000)),
      );
    });

    it('returns a JSON body whose retryAfter matches the Retry-After header', async () => {
      await exhaust(LOGIN, '203.0.113.60', LOGIN_LIMIT.maxRequests);

      const blocked = await publicApiRateLimitMiddleware(requestFor(LOGIN, '203.0.113.60'));
      const body = (await blocked!.json()) as { error: string; retryAfter: number };

      expect(blocked!.headers.get('Content-Type')).toBe('application/json');
      expect(body.error).toBe('Too Many Requests');
      expect(String(body.retryAfter)).toBe(blocked!.headers.get('Retry-After'));
    });

    it('reports zero remaining requests on the blocked response', async () => {
      await exhaust(LOGIN, '203.0.113.70', LOGIN_LIMIT.maxRequests);

      const blocked = await publicApiRateLimitMiddleware(requestFor(LOGIN, '203.0.113.70'));

      expect(blocked!.headers.get('X-RateLimit-Limit')).toBe(String(LOGIN_LIMIT.maxRequests));
      expect(blocked!.headers.get('X-RateLimit-Remaining')).toBe('0');
    });
  });

  describe('shared store across instances (not yet implemented)', () => {
    it.todo('enforces the limit across two app instances sharing one Redis store');
    it.todo('returns the Retry-After derived from the shared store TTL');
  });
});
