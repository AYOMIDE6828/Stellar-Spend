import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getIndexCandidates, queryOptimizer } from './query-optimizer';

describe('index and query audit (#1625)', () => {
  afterEach(() => queryOptimizer.clearMetrics());

  it('groups slow queries by normalized predicate and reports their timings', () => {
    queryOptimizer.recordQuery('SELECT * FROM transactions WHERE payout_order_id = $1', 1200);
    queryOptimizer.recordQuery('SELECT * FROM transactions WHERE payout_order_id = $2', 1800);
    queryOptimizer.recordQuery('SELECT * FROM transactions WHERE status = $1', 50);

    expect(getIndexCandidates()).toEqual([
      expect.objectContaining({
        whereColumns: ['payout_order_id'],
        count: 2,
        avgExecutionTime: 1500,
        maxExecutionTime: 1800,
      }),
    ]);
  });

  it('provides reversible indexes for the audited transaction lookup paths', () => {
    const up = readFileSync(join(process.cwd(), 'migrations/029_add_query_indexes.sql'), 'utf8');
    const down = readFileSync(join(process.cwd(), 'migrations/029_add_query_indexes.down.sql'), 'utf8');

    for (const name of [
      'idx_transactions_user_address',
      'idx_transactions_payout_order_id',
      'idx_transactions_status',
      'idx_transactions_timestamp_desc',
    ]) {
      expect(up).toContain(`CREATE INDEX IF NOT EXISTS ${name}`);
      expect(down).toContain(`DROP INDEX IF EXISTS ${name}`);
    }
  });
});
