import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db/client', () => ({ pool: { query } }));

import { reconcileAccount } from '../reconciliation';

describe('ledger reconciliation retries (#1626)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns the existing reconciliation for a repeated report and account', async () => {
    const saved = {
      id: 'reconciliation-1',
      report_id: 'report-1',
      account_id: 'asset_cash',
      reported_balance: '100.00',
      ledger_balance: '100.00',
      difference: '0.00',
      status: 'reconciled',
      reconciled_at: 1,
      notes: null,
      created_at: 1,
    };
    let writes = 0;
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO ledger_reconciliation')) {
        writes++;
        if (writes > 1 && !sql.includes('ON CONFLICT')) {
          throw Object.assign(new Error('duplicate key'), { code: '23505' });
        }
      }
      return { rows: [saved] };
    });

    const first = await reconcileAccount('asset_cash', 'report-1', '100.00', '100.00');
    const retry = await reconcileAccount('asset_cash', 'report-1', '100.00', '100.00');

    expect(retry).toEqual(first);
    expect(retry.id).toBe('reconciliation-1');
    expect(retry.status).toBe('reconciled');
  });
});
