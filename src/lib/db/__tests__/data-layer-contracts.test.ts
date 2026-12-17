import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseTransactionRepository } from '@/lib/repositories/implementations/database-transaction';
import { dal, DatabaseError } from '../dal';

const query = vi.hoisted(() => vi.fn());
vi.mock('../client', () => ({ pool: { query } }));
vi.mock('../query-optimizer', () => ({ queryOptimizer: { recordQuery: vi.fn() } }));

const repository = new DatabaseTransactionRepository();

beforeEach(() => {
  query.mockReset();
});

describe.each([
  { layer: 'repository', get: (id: string) => repository.get(id) },
  { layer: 'DAL', get: (id: string) => dal.getById(id) },
])('$layer transaction lookup', ({ get }) => {
  it('binds the ID and converts database fields into a domain transaction', async () => {
    const row = {
      id: 'tx-7',
      user_address: 'G7',
      timestamp: '1700000000000',
      finalized_at: null,
      amount: '10.50',
      currency: 'NGN',
      status: 'pending',
      beneficiary_institution: 'Example Bank',
      beneficiary_account_identifier: '007',
      beneficiary_account_name: 'Sam',
      beneficiary_currency: 'NGN',
    };
    query.mockResolvedValueOnce({ rows: [row], rowCount: 1 });

    await expect(get(row.id)).resolves.toEqual({
      id: row.id,
      userAddress: 'G7',
      timestamp: 1700000000000,
      amount: '10.50',
      currency: 'NGN',
      status: 'pending',
      beneficiary: {
        institution: 'Example Bank',
        accountIdentifier: '007',
        accountName: 'Sam',
        currency: 'NGN',
      },
    });
    expect(query).toHaveBeenCalledWith(expect.stringMatching(/WHERE id\s*=\s*\$1/i), [row.id]);
  });

  it('returns null for an absent row', async () => {
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await expect(get('missing')).resolves.toBeNull();
  });
});

it('preserves the driver error as the cause of the DAL error', async () => {
  const cause = new Error('connection lost');
  query.mockRejectedValueOnce(cause);
  const lookup = dal.getById('tx-7');
  await expect(lookup).rejects.toBeInstanceOf(DatabaseError);
  await expect(lookup).rejects.toMatchObject({ cause, message: expect.stringContaining('tx-7') });
});

describe('migration ordering and rollback', () => {
  const directory = resolve(process.cwd(), 'migrations');

  it('assigns a distinct numeric migration ID to every SQL file', () => {
    const ids = new Set<number>();
    for (const file of readdirSync(directory).filter((name) => name.endsWith('.sql'))) {
      expect(file).toMatch(/^\d+_[a-z0-9_]+\.sql$/);
      const id = Number(file.split('_')[0]);
      expect(ids.has(id), file).toBe(false);
      ids.add(id);
    }
  });

  it('keeps the idempotency table drop confined to the rollback block', () => {
    const sql = readFileSync(resolve(directory, '003_create_idempotency_keys.sql'), 'utf8');
    const blocks = sql.split(/^-- (?:up|down)\r?$/m);
    expect(sql.match(/^-- (?:up|down)(?=\r?$)/gm)).toEqual(['-- up', '-- down']);
    const [, up, down] = blocks;
    expect(up).toMatch(/CREATE TABLE IF NOT EXISTS idempotency_keys\b/i);
    expect(up).not.toMatch(/DROP TABLE/i);
    expect(down.replace(/--.*$/gm, '').trim()).toMatch(/^DROP TABLE IF EXISTS idempotency_keys;$/i);
  });
});
