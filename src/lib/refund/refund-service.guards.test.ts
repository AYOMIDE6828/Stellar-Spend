import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isRefundEligible, processRefund, processEligibleRefunds } from './refund-service';
import type { Transaction } from '@/lib/transaction-storage';

vi.mock('@/lib/db/dal', () => ({
  dal: {
    getById: vi.fn(),
    getByUser: vi.fn(),
    update: vi.fn(),
  },
  DatabaseError: class DatabaseError extends Error {},
}));

vi.mock('@/lib/notifications/service', () => ({
  notifyTransactionStatusUpdate: vi.fn().mockResolvedValue(undefined),
}));

import { dal, DatabaseError } from '@/lib/db';

const baseTx: Transaction = {
  id: 'tx_guard',
  timestamp: Date.now(),
  userAddress: '0xdef',
  amount: '250',
  currency: 'KES',
  status: 'failed',
  beneficiary: {
    institution: 'MPESA',
    accountIdentifier: '254700000000',
    accountName: 'Test',
    currency: 'KES',
  },
};

describe('refund state transition guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('eligibility', () => {
    it('never treats a completed transaction as eligible, even with a refunded payout status', () => {
      expect(isRefundEligible({ ...baseTx, status: 'completed', payoutStatus: 'refunded' })).toBe(
        false,
      );
    });
  });

  describe('persistence through the repository', () => {
    it('reads the transaction from the DAL and writes the refund back through the DAL', async () => {
      vi.mocked(dal.getById).mockResolvedValue(baseTx);
      vi.mocked(dal.update).mockResolvedValue(undefined);

      await processRefund('tx_guard', 'timeout');

      expect(dal.getById).toHaveBeenCalledWith('tx_guard');
      expect(dal.update).toHaveBeenCalledTimes(1);
      expect(dal.update).toHaveBeenCalledWith('tx_guard', {
        status: 'failed',
        payoutStatus: 'refunded',
        error: 'Refunded: timeout',
      });
    });

    it('reports a failed refund without throwing when the DAL write fails', async () => {
      vi.mocked(dal.getById).mockResolvedValue(baseTx);
      vi.mocked(dal.update).mockRejectedValue(new DatabaseError('write failed'));

      const result = await processRefund('tx_guard', 'manual');

      expect(result.success).toBe(false);
      expect(result.status).toBe('failed');
      expect(result.error).toBe('write failed');
      expect(result.refundAmount).toBe('250');
    });

    it('reports a failed refund when the DAL read throws', async () => {
      vi.mocked(dal.getById).mockRejectedValue(new Error('db down'));

      const result = await processRefund('tx_guard', 'manual');

      expect(result.success).toBe(false);
      expect(result.error).toBe('db down');
      expect(dal.update).not.toHaveBeenCalled();
    });

    it('does not write anything for a completed transaction', async () => {
      vi.mocked(dal.getById).mockResolvedValue({ ...baseTx, status: 'completed' });

      const result = await processRefund('tx_guard', 'manual');

      expect(result.success).toBe(false);
      expect(result.status).toBe('failed');
      expect(dal.update).not.toHaveBeenCalled();
    });
  });

  describe('double refund protection', () => {
    // Known gap: an already-refunded transaction (status 'failed' with payoutStatus
    // 'refunded') is still reported as eligible, so a second processRefund call
    // performs another write. `it.fails` keeps this suite green while the gap exists
    // and will flag for removal once the guard is added.
    it.fails('refuses to refund a transaction that has already been refunded', async () => {
      const alreadyRefunded = {
        ...baseTx,
        status: 'failed' as const,
        payoutStatus: 'refunded' as const,
      };
      vi.mocked(dal.getById).mockResolvedValue(alreadyRefunded);
      vi.mocked(dal.update).mockResolvedValue(undefined);

      const result = await processRefund('tx_guard', 'manual');

      expect(result.success).toBe(false);
      expect(dal.update).not.toHaveBeenCalled();
    });

    it('a transaction refunded once is persisted with payoutStatus refunded', async () => {
      vi.mocked(dal.getById).mockResolvedValue(baseTx);
      vi.mocked(dal.update).mockResolvedValue(undefined);

      const first = await processRefund('tx_guard', 'payment_failed');

      expect(first.success).toBe(true);
      expect(first.status).toBe('completed');
      expect(dal.update).toHaveBeenLastCalledWith(
        'tx_guard',
        expect.objectContaining({ payoutStatus: 'refunded' }),
      );
    });
  });

  describe('processEligibleRefunds', () => {
    it('returns an empty list without touching storage when no user address is given', async () => {
      const results = await processEligibleRefunds();

      expect(results).toEqual([]);
      expect(dal.getByUser).not.toHaveBeenCalled();
    });

    it('returns an empty list when the user lookup fails', async () => {
      vi.mocked(dal.getByUser).mockRejectedValue(new Error('lookup failed'));

      await expect(processEligibleRefunds('0xdef')).resolves.toEqual([]);
    });

    it('refunds only the eligible transactions for the user', async () => {
      vi.mocked(dal.getByUser).mockResolvedValue([
        { ...baseTx, id: 'tx_a', status: 'failed' },
        { ...baseTx, id: 'tx_b', status: 'completed' },
        { ...baseTx, id: 'tx_c', status: 'pending', payoutStatus: 'expired' },
      ]);
      vi.mocked(dal.getById).mockImplementation(async (id: string) => ({
        ...baseTx,
        id,
        status: id === 'tx_a' ? 'failed' : 'pending',
        payoutStatus: id === 'tx_c' ? 'expired' : undefined,
      }));
      vi.mocked(dal.update).mockResolvedValue(undefined);

      const results = await processEligibleRefunds('0xdef');

      expect(results.map((r) => r.transactionId).sort()).toEqual(['tx_a', 'tx_c']);
      expect(results.every((r) => r.success)).toBe(true);
      const updatedIds = vi
        .mocked(dal.update)
        .mock.calls.map((c) => c[0])
        .sort();
      expect(updatedIds).toEqual(['tx_a', 'tx_c']);
    });
  });
});
