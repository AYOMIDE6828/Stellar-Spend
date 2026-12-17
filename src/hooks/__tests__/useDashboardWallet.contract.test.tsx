import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDashboardWallet } from '../useDashboardWallet';

const ADDRESS = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

describe('dashboard wallet connection contract', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps legacy connection aliases on the same state source', () => {
    const { result } = renderHook(useDashboardWallet);
    expect(result.current.connect).toBe(result.current.handleConnect);
    expect(result.current.disconnect).toBe(result.current.handleDisconnect);
    expect(result.current.isConnected).toBe(false);

    act(() => result.current.connect());
    expect(result.current.isConnecting).toBe(true);
    act(() => vi.advanceTimersByTime(1_000));
    expect(result.current.isConnected).toBe(true);
    expect(result.current.walletAddress).toBe(ADDRESS);
    expect(result.current.isConnecting).toBe(false);

    act(() => result.current.disconnect());
    expect(result.current.isConnected).toBe(false);
    expect(result.current.walletAddress).toBeUndefined();
    expect(result.current.resetKey).toBe(1);
  });

  it('does not reconnect after disconnecting during a pending connection', () => {
    const { result } = renderHook(useDashboardWallet);
    act(() => result.current.handleConnect());
    act(() => result.current.handleDisconnect());
    act(() => vi.advanceTimersByTime(1_000));
    expect(result.current.isConnected).toBe(false);
    expect(result.current.isConnecting).toBe(false);
    expect(result.current.walletAddress).toBeUndefined();
  });

  it('cleans up pending connection work on unmount', () => {
    const { result, unmount } = renderHook(useDashboardWallet);
    act(() => result.current.handleConnect());
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
