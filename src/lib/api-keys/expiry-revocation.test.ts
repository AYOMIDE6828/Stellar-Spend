/**
 * Issue #1668 — Auth & API keys: expiry, revocation, and privilege escalation
 *
 * Covers:
 *  - Keys with a past expiresAt are rejected (expiry enforcement)
 *  - Keys with status 'revoked' or 'rotated' are rejected (revocation)
 *  - A key cannot access a scope it was not granted (privilege escalation prevention)
 *  - Deterministic fixtures, fake timers, no live network calls
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Fake timers — deterministic clock ─────────────────────────────────────────
// Pin Date.now() so expiry comparisons are stable across runs.
const FIXED_NOW = 1_700_000_000_000; // 2023-11-14T22:13:20.000Z

// ── DB mock ───────────────────────────────────────────────────────────────────
const poolQueryMock = vi.fn();

vi.mock('@/lib/db/client', () => ({
  pool: { query: poolQueryMock },
}));

import { authenticateApiKey } from '@/lib/api-keys/service';
import { hasRequiredScope } from '@/lib/api-keys/scopes';
import type { ApiKeyRecord, ApiKeyScope } from '@/lib/api-keys/types';

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeDbRow(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'key_test',
    name: 'Test Key',
    key_prefix: 'abc123',
    key_hash: 'somehash',
    status: 'active',
    scopes: JSON.stringify(['read:quotes']),
    rate_limit_max_requests: 60,
    rate_limit_window_ms: 60_000,
    usage_count: 0,
    expires_at: null,
    revoked_at: null,
    revoked_reason: null,
    rotated_from_key_id: null,
    last_used_at: null,
    last_rotated_at: null,
    created_at: FIXED_NOW - 86_400_000,
    updated_at: FIXED_NOW - 86_400_000,
    ...overrides,
  };
}

function makeApiKeyRecord(scopes: ApiKeyScope[]): ApiKeyRecord {
  return {
    id: 'key_priv_test',
    name: 'Privilege Test Key',
    keyPrefix: 'prv',
    status: 'active',
    scopes,
    rateLimitMaxRequests: 60,
    rateLimitWindowMs: 60_000,
    usageCount: 0,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
  };
}

// ── Suite ──────────────────────────────────────────────────────────────────────

describe('API key expiry and revocation (#1668)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Pin time so expiry thresholds are deterministic
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── Expiry ───────────────────────────────────────────────────────────────────

  describe('key expiry', () => {
    it('accepts an active key with no expiry', async () => {
      poolQueryMock.mockResolvedValueOnce({ rows: [makeDbRow()] });
      const result = await authenticateApiKey('ssp_live_abc.secret');
      expect(result).not.toBeNull();
      expect(result!.id).toBe('key_test');
    });

    it('accepts an active key whose expiresAt is in the future', async () => {
      poolQueryMock.mockResolvedValueOnce({
        rows: [makeDbRow({ expires_at: FIXED_NOW + 3_600_000 })], // +1 hour
      });
      const result = await authenticateApiKey('ssp_live_abc.secret');
      expect(result).not.toBeNull();
    });

    it('rejects an active key whose expiresAt is in the past', async () => {
      poolQueryMock.mockResolvedValueOnce({
        rows: [makeDbRow({ expires_at: FIXED_NOW - 1 })], // 1 ms in the past
      });
      const result = await authenticateApiKey('ssp_live_abc.secret');
      expect(result).toBeNull();
    });

    it('rejects an active key whose expiresAt equals exactly now', async () => {
      // The boundary condition: expires_at === Date.now() should be rejected
      // (non-inclusive window — key expired when expiresAt <= now)
      poolQueryMock.mockResolvedValueOnce({
        rows: [makeDbRow({ expires_at: FIXED_NOW })],
      });
      const result = await authenticateApiKey('ssp_live_abc.secret');
      expect(result).toBeNull();
    });

    it('rejects a key expired well in the past', async () => {
      poolQueryMock.mockResolvedValueOnce({
        rows: [makeDbRow({ expires_at: FIXED_NOW - 86_400_000 })], // expired 24h ago
      });
      const result = await authenticateApiKey('ssp_live_abc.secret');
      expect(result).toBeNull();
    });
  });

  // ── Revocation ────────────────────────────────────────────────────────────────

  describe('key revocation', () => {
    it('rejects a key with status "revoked"', async () => {
      poolQueryMock.mockResolvedValueOnce({
        rows: [makeDbRow({ status: 'revoked', revoked_at: FIXED_NOW - 60_000 })],
      });
      const result = await authenticateApiKey('ssp_live_abc.secret');
      expect(result).toBeNull();
    });

    it('rejects a key with status "rotated"', async () => {
      poolQueryMock.mockResolvedValueOnce({
        rows: [makeDbRow({ status: 'rotated', last_rotated_at: FIXED_NOW - 60_000 })],
      });
      const result = await authenticateApiKey('ssp_live_abc.secret');
      expect(result).toBeNull();
    });

    it('rejects a revoked key even if expiresAt is in the future', async () => {
      poolQueryMock.mockResolvedValueOnce({
        rows: [
          makeDbRow({
            status: 'revoked',
            expires_at: FIXED_NOW + 86_400_000,
            revoked_at: FIXED_NOW,
          }),
        ],
      });
      const result = await authenticateApiKey('ssp_live_abc.secret');
      expect(result).toBeNull();
    });

    it('returns null when the key hash is not found in the DB', async () => {
      poolQueryMock.mockResolvedValueOnce({ rows: [] });
      const result = await authenticateApiKey('ssp_live_nonexistent.key');
      expect(result).toBeNull();
    });
  });
});

// ── Privilege escalation prevention (#1668) ────────────────────────────────────

describe('Privilege escalation prevention (#1668)', () => {
  // A key may only access routes whose required scope it was explicitly granted.
  // These tests verify that holding scope A does not implicitly grant scope B.

  it('a read:quotes key cannot access write:payouts routes', () => {
    const key = makeApiKeyRecord(['read:quotes']);
    expect(hasRequiredScope(key, 'write:payouts')).toBe(false);
  });

  it('a read:transactions key cannot access write:transactions routes', () => {
    const key = makeApiKeyRecord(['read:transactions']);
    expect(hasRequiredScope(key, 'write:transactions')).toBe(false);
  });

  it('a write:transactions key does not implicitly gain read:analytics', () => {
    const key = makeApiKeyRecord(['write:transactions']);
    expect(hasRequiredScope(key, 'read:analytics')).toBe(false);
  });

  it('a read:merchant key cannot access write:merchant routes', () => {
    const key = makeApiKeyRecord(['read:merchant']);
    expect(hasRequiredScope(key, 'write:merchant')).toBe(false);
  });

  it('a read:webhooks key cannot access write:webhooks routes', () => {
    const key = makeApiKeyRecord(['read:webhooks']);
    expect(hasRequiredScope(key, 'write:webhooks')).toBe(false);
  });

  it('a write:payouts key does not grant read:api-keys', () => {
    const key = makeApiKeyRecord(['write:payouts']);
    expect(hasRequiredScope(key, 'read:api-keys')).toBe(false);
  });

  it('a key with multiple non-admin scopes cannot access admin:* routes', () => {
    const key = makeApiKeyRecord(['read:quotes', 'read:transactions', 'write:payouts']);
    // admin:* scope must be explicit
    expect(hasRequiredScope(key, 'admin:*')).toBe(false);
  });

  it('only admin:* grants access to all scopes including admin:*', () => {
    const adminKey = makeApiKeyRecord(['admin:*']);
    expect(hasRequiredScope(adminKey, 'read:quotes')).toBe(true);
    expect(hasRequiredScope(adminKey, 'write:payouts')).toBe(true);
    expect(hasRequiredScope(adminKey, 'admin:*')).toBe(true);
  });

  it('an empty-scope key cannot access any protected route', () => {
    const noScopeKey = makeApiKeyRecord([]);
    const allScopes: ApiKeyScope[] = [
      'read:quotes',
      'write:payouts',
      'read:transactions',
      'write:transactions',
      'read:analytics',
      'read:merchant',
      'write:merchant',
      'read:webhooks',
      'write:webhooks',
      'admin:*',
    ];
    for (const scope of allScopes) {
      expect(hasRequiredScope(noScopeKey, scope)).toBe(false);
    }
  });

  it('a key with a legacy "transactions:read" scope cannot bypass write:payouts', () => {
    // Legacy scope format should not implicitly grant new-format scopes
    const legacyKey = makeApiKeyRecord(['transactions:read']);
    expect(hasRequiredScope(legacyKey, 'write:payouts')).toBe(false);
    expect(hasRequiredScope(legacyKey, 'write:transactions')).toBe(false);
  });
});
