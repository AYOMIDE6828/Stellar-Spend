import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useTransactionHistory } from '../useTransactionHistory';
import { apiGet } from '@/lib/api/client';
import { TransactionStorage, type Transaction } from '@/lib/transaction-storage';

vi.mock('@/lib/api/client', () => ({ apiGet: vi.fn(), apiPatch: vi.fn(), apiPost: vi.fn(), ApiErrorClass: class extends Error {} }));
vi.mock('@/lib/transaction-storage', () => ({ TransactionStorage: { getByUser: vi.fn() } }));
vi.mock('@/contexts/NotificationProvider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

const transaction = (walletAddress: string): Transaction => ({
  id: walletAddress,
  userAddress: walletAddress,
  amount: '10',
  currency: 'USD',
  timestamp: 1,
  beneficiary: { institution: 'Bank', accountIdentifier: '123', accountName: 'Test', currency: 'USD' },
  status: 'pending',
});

describe('transaction history request lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(TransactionStorage.getByUser).mockReturnValue([]);
  });

  it('aborts an obsolete request when the wallet changes and ignores its late result', async () => {
    let resolveOld!: (value: Transaction[]) => void;
    vi.mocked(apiGet)
      .mockImplementationOnce(() => new Promise<Transaction[]>((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce([transaction('NEW')]);

    const { result, rerender } = renderHook(({ wallet }) => useTransactionHistory(wallet), {
      initialProps: { wallet: 'OLD' },
    });
    const oldRequest = vi.mocked(apiGet).mock.calls[0];
    const oldSignal = (oldRequest[1] as { signal?: AbortSignal } | undefined)?.signal;
    expect(oldSignal).toBeInstanceOf(AbortSignal);

    rerender({ wallet: 'NEW' });
    expect(oldSignal?.aborted).toBe(true);
    await act(async () => { resolveOld([transaction('OLD')]); });
    expect(result.current.transactions).toEqual([transaction('NEW')]);
  });

  it('aborts an in-flight request when the consumer unmounts', () => {
    vi.mocked(apiGet).mockImplementationOnce(() => new Promise<Transaction[]>(() => {}));
    const { unmount } = renderHook(() => useTransactionHistory('OLD'));
    const signal = (vi.mocked(apiGet).mock.calls[0][1] as { signal?: AbortSignal } | undefined)?.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    unmount();
    expect(signal?.aborted).toBe(true);
  });
});
