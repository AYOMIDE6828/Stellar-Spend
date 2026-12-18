import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from 'postgres';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

import { SorobanEventIndexer } from '../event-indexer';

const RPC_URL = 'http://rpc.test';
const CONTRACT_ID = 'CAAAAA';

interface FakeDbOptions {
  storedLedger?: number | null;
  duplicateTxHashes?: string[];
  maxLedgerAfterInsert?: number;
  knownTransactionHashes?: string[];
  storedEvents?: Array<Record<string, unknown>>;
}

/**
 * In-memory stand-in for the tagged-template `postgres` client. Routes queries
 * by their SQL text and records the indexer_state upserts so restart behaviour
 * can be asserted without a real database.
 */
function createFakeDb(options: FakeDbOptions = {}) {
  const state = {
    indexerRow:
      options.storedLedger === null || options.storedLedger === undefined
        ? null
        : {
            last_processed_ledger: options.storedLedger,
            last_processed_hash: 'hash-stored',
            last_processed_at: new Date('2026-01-01T00:00:00Z'),
          },
    inserted: [] as Array<{ tx_hash: string; ledger: number }>,
    stateUpserts: [] as Array<{ ledger: number; hash: string }>,
    transactionUpdates: [] as string[],
  };
  const duplicates = new Set(options.duplicateTxHashes ?? []);

  const db = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join('?');

    if (sql.includes('FROM indexer_state')) {
      return state.indexerRow ? [state.indexerRow] : [];
    }
    if (sql.includes('INSERT INTO soroban_events')) {
      const txHash = values[3] as string;
      const ledger = values[4] as number;
      if (duplicates.has(txHash)) return [];
      state.inserted.push({ tx_hash: txHash, ledger });
      return [{ id: `row-${txHash}` }];
    }
    if (sql.includes('SELECT id FROM transactions')) {
      const txHash = values[0] as string;
      return (options.knownTransactionHashes ?? []).includes(txHash) ? [{ id: 'tx-row' }] : [];
    }
    if (sql.includes('UPDATE transactions')) {
      state.transactionUpdates.push(values[0] as string);
      return [];
    }
    if (sql.includes('SELECT * FROM soroban_events')) {
      const txHash = values[0] as string;
      return (options.storedEvents ?? []).filter((e) => e.tx_hash === txHash);
    }
    if (sql.includes('MAX(ledger_sequence)')) {
      const maxLedger =
        options.maxLedgerAfterInsert ??
        state.inserted.reduce((max, e) => Math.max(max, e.ledger), 0);
      const last = state.inserted[state.inserted.length - 1];
      return [{ max_ledger: maxLedger, tx_hash: last?.tx_hash ?? '' }];
    }
    if (sql.includes('INSERT INTO indexer_state')) {
      const ledger = values[0] as number;
      const hash = values[1] as string;
      state.stateUpserts.push({ ledger, hash });
      state.indexerRow = {
        last_processed_ledger: ledger,
        last_processed_hash: hash,
        last_processed_at: new Date(),
      };
      return [];
    }
    return [];
  });

  return { db: db as unknown as Database, state, mock: db };
}

function rpcEvent(id: string, txHash: string, ledgerSequence: number) {
  return {
    id,
    type: 'deposit',
    data: { amount: '1000' },
    txHash,
    ledgerSequence,
    timestamp: 1_700_000_000,
  };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('SorobanEventIndexer cursor persistence and resilience', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  describe('cursor persistence', () => {
    it('reads the persisted cursor from indexer_state', async () => {
      const { db } = createFakeDb({ storedLedger: 4200 });
      const indexer = new SorobanEventIndexer(db, RPC_URL, [CONTRACT_ID]);

      const state = await indexer.getIndexerState();

      expect(state.lastProcessedLedger).toBe(4200);
      expect(state.lastProcessedHash).toBe('hash-stored');
    });

    it('starts from ledger 0 when no cursor has been persisted yet', async () => {
      const { db } = createFakeDb({ storedLedger: null });
      const indexer = new SorobanEventIndexer(db, RPC_URL, [CONTRACT_ID]);
      fetchMock.mockResolvedValue(jsonResponse({ result: { events: [] } }));

      const state = await indexer.getIndexerState();
      await indexer.indexEvents();

      expect(state.lastProcessedLedger).toBe(0);
      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body.params[0].startLedger).toBe(0);
    });

    it('persists the cursor to the highest indexed ledger after new events are stored', async () => {
      const { db, state } = createFakeDb({ storedLedger: 0, maxLedgerAfterInsert: 1005 });
      const indexer = new SorobanEventIndexer(db, RPC_URL, [CONTRACT_ID]);
      fetchMock.mockResolvedValue(
        jsonResponse({
          result: {
            events: [rpcEvent('e1', 'tx-1', 1003), rpcEvent('e2', 'tx-2', 1005)],
          },
        }),
      );

      const count = await indexer.indexEvents();

      expect(count).toBe(2);
      expect(state.stateUpserts).toEqual([{ ledger: 1005, hash: 'tx-2' }]);
    });

    it('does not advance the cursor when no events were stored', async () => {
      const { db, state } = createFakeDb({ storedLedger: 900 });
      const indexer = new SorobanEventIndexer(db, RPC_URL, [CONTRACT_ID]);
      fetchMock.mockResolvedValue(jsonResponse({ result: { events: [] } }));

      const count = await indexer.indexEvents();

      expect(count).toBe(0);
      expect(state.stateUpserts).toHaveLength(0);
    });

    it('resumes from the persisted cursor after a restart without losing or re-reading events', async () => {
      const first = createFakeDb({ storedLedger: 0, maxLedgerAfterInsert: 1002 });
      const firstRun = new SorobanEventIndexer(first.db, RPC_URL, [CONTRACT_ID]);
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          result: {
            events: [rpcEvent('e1', 'tx-1', 1001), rpcEvent('e2', 'tx-2', 1002)],
          },
        }),
      );
      await firstRun.indexEvents();

      // Simulate a process restart: a brand-new indexer reading the same database state.
      const restarted = new SorobanEventIndexer(first.db, RPC_URL, [CONTRACT_ID]);
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ result: { events: [rpcEvent('e3', 'tx-3', 1003)] } }),
      );
      const count = await restarted.indexEvents();

      expect(count).toBe(1);
      const secondRequest = JSON.parse(fetchMock.mock.calls[1][1].body);
      expect(secondRequest.params[0].startLedger).toBe(1002);
      expect(first.state.inserted.map((e) => e.tx_hash)).toEqual(['tx-1', 'tx-2', 'tx-3']);
    });
  });

  describe('RPC failure handling', () => {
    it('returns no events and does not throw when the RPC responds with an error', async () => {
      const { db, state } = createFakeDb({ storedLedger: 10 });
      const indexer = new SorobanEventIndexer(db, RPC_URL, [CONTRACT_ID]);
      fetchMock.mockResolvedValue(jsonResponse({ error: { code: -32600, message: 'bad' } }));

      await expect(indexer.indexEvents()).resolves.toBe(0);
      expect(state.inserted).toHaveLength(0);
      expect(state.stateUpserts).toHaveLength(0);
    });

    it('treats a network failure as an empty batch so the cursor is not advanced', async () => {
      const { db, state } = createFakeDb({ storedLedger: 10 });
      const indexer = new SorobanEventIndexer(db, RPC_URL, [CONTRACT_ID]);
      fetchMock.mockRejectedValue(new Error('socket hang up'));

      await expect(indexer.indexEvents()).resolves.toBe(0);
      expect(state.stateUpserts).toHaveLength(0);
    });

    it('keeps indexing other contracts when one contract fetch fails', async () => {
      const { db, state } = createFakeDb({ storedLedger: 0, maxLedgerAfterInsert: 2001 });
      const indexer = new SorobanEventIndexer(db, RPC_URL, ['CBAD', 'CGOOD']);
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ error: { code: -1, message: 'down' } }))
        .mockResolvedValueOnce(
          jsonResponse({ result: { events: [rpcEvent('e9', 'tx-good', 2001)] } }),
        );

      const count = await indexer.indexEvents();

      expect(count).toBe(1);
      expect(state.inserted).toEqual([{ tx_hash: 'tx-good', ledger: 2001 }]);
    });
  });

  describe('deduplication across restarts', () => {
    it('does not count events already stored by a previous run', async () => {
      const { db, state } = createFakeDb({
        storedLedger: 0,
        duplicateTxHashes: ['tx-old'],
        maxLedgerAfterInsert: 1500,
      });
      const indexer = new SorobanEventIndexer(db, RPC_URL, [CONTRACT_ID]);
      fetchMock.mockResolvedValue(
        jsonResponse({
          result: {
            events: [rpcEvent('e-old', 'tx-old', 1400), rpcEvent('e-new', 'tx-new', 1500)],
          },
        }),
      );

      const count = await indexer.indexEvents();

      expect(count).toBe(1);
      expect(state.inserted.map((e) => e.tx_hash)).toEqual(['tx-new']);
    });
  });

  describe('transaction mapping and reconciliation', () => {
    it('links an indexed event to its transaction and marks it verified on chain', async () => {
      const { db, state } = createFakeDb({
        storedLedger: 0,
        maxLedgerAfterInsert: 3000,
        knownTransactionHashes: ['tx-linked'],
      });
      const indexer = new SorobanEventIndexer(db, RPC_URL, [CONTRACT_ID]);
      fetchMock.mockResolvedValue(
        jsonResponse({ result: { events: [rpcEvent('e-link', 'tx-linked', 3000)] } }),
      );

      await indexer.indexEvents();

      expect(state.transactionUpdates).toEqual(['e-link']);
    });

    it('does not update any transaction when no matching transaction exists', async () => {
      const { db, state } = createFakeDb({ storedLedger: 0, maxLedgerAfterInsert: 3000 });
      const indexer = new SorobanEventIndexer(db, RPC_URL, [CONTRACT_ID]);
      fetchMock.mockResolvedValue(
        jsonResponse({ result: { events: [rpcEvent('e-orphan', 'tx-orphan', 3000)] } }),
      );

      await indexer.indexEvents();

      expect(state.transactionUpdates).toHaveLength(0);
    });

    it('reports pending_indexing when no events exist for a transaction', async () => {
      const { db } = createFakeDb();
      const indexer = new SorobanEventIndexer(db, RPC_URL, [CONTRACT_ID]);

      await expect(indexer.reconcileStatus('tx-unknown')).resolves.toEqual({
        onChain: false,
        status: 'pending_indexing',
      });
    });

    it('reports success when an indexed success event exists for a transaction', async () => {
      const { db } = createFakeDb({
        storedEvents: [
          {
            id: 'ev-1',
            contract_id: CONTRACT_ID,
            event_type: 'success',
            event_data: {},
            tx_hash: 'tx-ok',
            ledger_sequence: 7,
            created_at: new Date(),
            indexed_at: new Date(),
          },
        ],
      });
      const indexer = new SorobanEventIndexer(db, RPC_URL, [CONTRACT_ID]);

      await expect(indexer.reconcileStatus('tx-ok')).resolves.toEqual({
        onChain: true,
        status: 'success',
      });
    });

    it('reports failed when indexed events exist but none is a success event', async () => {
      const { db } = createFakeDb({
        storedEvents: [
          {
            id: 'ev-2',
            contract_id: CONTRACT_ID,
            event_type: 'deposit',
            event_data: {},
            tx_hash: 'tx-bad',
            ledger_sequence: 8,
            created_at: new Date(),
            indexed_at: new Date(),
          },
        ],
      });
      const indexer = new SorobanEventIndexer(db, RPC_URL, [CONTRACT_ID]);

      await expect(indexer.reconcileStatus('tx-bad')).resolves.toEqual({
        onChain: true,
        status: 'failed',
      });
    });
  });
});
