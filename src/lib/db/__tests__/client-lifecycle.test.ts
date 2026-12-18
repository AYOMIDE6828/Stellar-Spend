import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  construct: vi.fn(),
  query: vi.fn(),
  connect: vi.fn(),
  end: vi.fn(),
  on: vi.fn(),
  recordDbQuery: vi.fn(),
}));

vi.mock('pg', () => ({
  Pool: class {
    totalCount = 3;
    idleCount = 1;
    waitingCount = 2;
    query = mocks.query;
    connect = mocks.connect;
    end = mocks.end;
    on = mocks.on;

    constructor(config: unknown) {
      mocks.construct(config);
    }
  },
}));
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../../performance', () => ({ recordDbQuery: mocks.recordDbQuery }));

import { closePool, getPoolMetrics, getSharedPoolStats, pool } from '../client';
import { connectionPoolManager } from '../connection-pool';

describe('shared database pool lifecycle', () => {
  beforeEach(() => {
    mocks.query.mockReset();
    mocks.connect.mockReset();
    mocks.end.mockReset();
    mocks.recordDbQuery.mockReset();
  });

  it('creates one pool with connection and statement timeouts', () => {
    expect(mocks.construct).toHaveBeenCalledTimes(1);
    expect(mocks.construct).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionString: process.env.DATABASE_URL,
        connectionTimeoutMillis: 5000,
        statement_timeout: 30000,
      }),
    );
    expect(connectionPoolManager.getPoolStats()).toEqual(getSharedPoolStats());
    expect(mocks.construct).toHaveBeenCalledTimes(1);
  });

  it('delegates queries to the shared pool and records failures', async () => {
    const failure = new Error('database unavailable');
    mocks.query.mockRejectedValueOnce(failure);

    await expect(pool.query('SELECT  1')).rejects.toBe(failure);

    expect(mocks.query).toHaveBeenCalledWith('SELECT  1');
    expect(mocks.recordDbQuery).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'SELECT 1' }),
    );
    expect(getPoolMetrics().errors).toBeGreaterThan(0);
  });

  it('waits for the shared pool to close', async () => {
    mocks.end.mockResolvedValueOnce(undefined);
    await closePool();
    expect(mocks.end).toHaveBeenCalledTimes(1);
  });
});
