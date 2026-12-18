import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.hoisted(() => vi.fn());

vi.mock('../client', () => ({ pool: { query } }));
vi.mock('../query-optimizer', () => ({ queryOptimizer: { recordQuery: vi.fn() } }));

import { dal, DatabaseError } from '../dal';

describe('transaction data access boundary', () => {
  beforeEach(() => {
    query.mockReset();
  });

  it('passes user input as a parameter, never as SQL text', async () => {
    const address = "G' OR 1=1 --";
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    expect(await dal.getByUser(address)).toEqual([]);

    const [sql, parameters] = query.mock.calls[0];
    expect(sql).toContain('LOWER(user_address) = LOWER($1)');
    expect(sql).not.toContain(address);
    expect(parameters).toEqual([address]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('uses a single parameterized batch query for several ids', async () => {
    const ids = ['one', "two' --"];
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    expect(await dal.getByIds(ids)).toEqual([]);

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain('id = ANY($1::text[])');
    expect(query.mock.calls[0][1]).toEqual([ids]);
  });

  it('does not contact the database for an empty batch', async () => {
    expect(await dal.getByIds([])).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it('preserves the query error as the DatabaseError cause', async () => {
    const failure = new Error('connection lost');
    query.mockRejectedValueOnce(failure);

    await expect(dal.getById('tx-1')).rejects.toMatchObject({
      name: DatabaseError.name,
      cause: failure,
    });
  });
});
