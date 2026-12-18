/**
 * Reusable Stellar SDK and wallet mocks (#1664)
 * Build reusable RPC and signer mocks; cover rejection and network mismatch.
 * No live network calls — fetch and @stellar/freighter-api are mocked.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ── Mock @stellar/freighter-api before importing anything that uses it ─────────

vi.mock('@stellar/freighter-api', () => ({
  isConnected: vi.fn(),
  getAddress: vi.fn(),
  requestAccess: vi.fn(),
  signTransaction: vi.fn(),
  getNetworkDetails: vi.fn(),
}));

import * as freighterApi from '@stellar/freighter-api';
import { StellarWalletAdapter, _resetAdapterSingleton } from '../wallet-adapter';
import { StellarClient, _resetStellarClient } from '../client';
import { Account, Networks } from '@stellar/stellar-sdk';

// ── Helpers ───────────────────────────────────────────────────────────────────

const MAINNET_PASSPHRASE = 'Public Global Stellar Network ; September 2015';
const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const VALID_PUBLIC_KEY = 'GBRPYHIL2CI3WHZDTOOQFC6EB4RRRKC3D5NJ5XASFXWF5UCLCJLXIEO';
const SIGNED_XDR = 'AAAAAQAAAAC...signed';

const mockIsConnected = vi.mocked(freighterApi.isConnected);
const mockGetAddress = vi.mocked(freighterApi.getAddress);
const mockRequestAccess = vi.mocked(freighterApi.requestAccess);
const mockSignTransaction = vi.mocked(freighterApi.signTransaction);
const mockGetNetworkDetails = vi.mocked(freighterApi.getNetworkDetails);

/** Reusable RPC response mock — returns a JSON-RPC success body. */
function makeRpcFetchMock(result: unknown): ReturnType<typeof vi.fn> {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: vi.fn().mockResolvedValue({ jsonrpc: '2.0', id: '1', result }),
  });
}

/** Reusable RPC response mock — simulates an HTTP failure. */
function makeRpcFetchErrorMock(status: number, statusText: string): ReturnType<typeof vi.fn> {
  return vi.fn().mockResolvedValue({
    ok: false,
    status,
    statusText,
    json: vi.fn().mockResolvedValue({}),
  });
}

/** Reusable signer mock — simulates a successful Freighter sign. */
function setupFreighterConnected(): void {
  mockGetNetworkDetails.mockResolvedValue({
    networkPassphrase: MAINNET_PASSPHRASE,
    network: 'PUBLIC',
    networkUrl: 'https://horizon.stellar.org',
    sorobanRpcUrl: undefined,
  });
  mockIsConnected.mockResolvedValue({ isConnected: true });
  mockGetAddress.mockResolvedValue({ address: VALID_PUBLIC_KEY });
  mockRequestAccess.mockResolvedValue({ address: VALID_PUBLIC_KEY });
  mockSignTransaction.mockResolvedValue({ signedTxXdr: SIGNED_XDR });
}

/** Reusable signer mock — simulates user rejection. */
function setupFreighterRejected(): void {
  mockGetNetworkDetails.mockResolvedValue({
    networkPassphrase: MAINNET_PASSPHRASE,
    network: 'PUBLIC',
    networkUrl: 'https://horizon.stellar.org',
    sorobanRpcUrl: undefined,
  });
  mockIsConnected.mockResolvedValue({ isConnected: true });
  mockGetAddress.mockResolvedValue({ address: VALID_PUBLIC_KEY });
  mockRequestAccess.mockResolvedValue({ address: VALID_PUBLIC_KEY });
  mockSignTransaction.mockResolvedValue({
    error: { message: 'User declined' },
    signedTxXdr: undefined,
  });
}

function setLobstrWindow(present: boolean, overrides: Record<string, unknown> = {}): void {
  if (typeof window === 'undefined') return;
  if (present) {
    Object.defineProperty(window, 'lobstr', {
      value: {
        connect: vi.fn().mockResolvedValue({ publicKey: VALID_PUBLIC_KEY }),
        signTransaction: vi.fn().mockResolvedValue({ signedXdr: SIGNED_XDR }),
        ...overrides,
      },
      writable: true,
      configurable: true,
    });
  } else {
    try {
      delete (window as unknown as Record<string, unknown>).lobstr;
    } catch {
      // ignore
    }
  }
}

// ── Setup / teardown ──────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
  _resetAdapterSingleton();
  setLobstrWindow(false);
});

afterEach(() => {
  _resetAdapterSingleton();
  _resetStellarClient();
  setLobstrWindow(false);
  vi.unstubAllGlobals();
});

// ── Reusable RPC mock — StellarClient ─────────────────────────────────────────

describe('StellarClient — reusable RPC mock (#1664)', () => {
  const HORIZON_URL = 'https://horizon-testnet.stellar.org';
  const RPC_URL = 'https://soroban-testnet.stellar.org';

  it('sendRpcRequest resolves with the result from a mocked RPC response', async () => {
    vi.stubGlobal('fetch', makeRpcFetchMock({ status: 'success' }));

    const client = new StellarClient(HORIZON_URL, RPC_URL);
    const result = await client.sendRpcRequest('getTransaction', ['hash123']);

    expect(result).toMatchObject({ result: { status: 'success' } });
  });

  it('simulateTransaction resolves with the mocked simulation result', async () => {
    vi.stubGlobal('fetch', makeRpcFetchMock({ cost: { cpuInsns: '1000', memBytes: '500' } }));

    const client = new StellarClient(HORIZON_URL, RPC_URL);
    const result = await client.simulateTransaction('AAAAAQAAAAC...xdr');

    expect(result).toMatchObject({
      result: { cost: { cpuInsns: '1000', memBytes: '500' } },
    });
  });

  it('buildPaymentTransaction constructs a transaction without a network call', () => {
    const client = new StellarClient(HORIZON_URL, RPC_URL, Networks.TESTNET);
    const sourceAccount = new Account(VALID_PUBLIC_KEY, '100');

    const tx = client.buildPaymentTransaction(
      sourceAccount,
      'GCFXABCDE2YTKABCDE2YTKABCDE2YTKABCDE2YTKABCDE2YTKABCDE2YT',
      'native',
      '10.00',
    );

    expect(tx).toBeDefined();
    expect(tx.operations).toHaveLength(1);
  });
});

// ── RPC rejection ─────────────────────────────────────────────────────────────

describe('StellarClient — RPC rejection (#1664)', () => {
  const HORIZON_URL = 'https://horizon-testnet.stellar.org';
  const RPC_URL = 'https://soroban-testnet.stellar.org';

  it('sendRpcRequest throws when the HTTP response is not ok', async () => {
    vi.stubGlobal('fetch', makeRpcFetchErrorMock(503, 'Service Unavailable'));

    const client = new StellarClient(HORIZON_URL, RPC_URL, Networks.TESTNET, {
      maxAttempts: 1,
      initialDelayMs: 0,
      maxDelayMs: 0,
      backoffMultiplier: 1,
    });

    await expect(client.sendRpcRequest('getTransaction', ['x'])).rejects.toThrow();
  });

  it('sendRpcRequest throws after exhausting retries on network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));

    const client = new StellarClient(HORIZON_URL, RPC_URL, Networks.TESTNET, {
      maxAttempts: 2,
      initialDelayMs: 0,
      maxDelayMs: 0,
      backoffMultiplier: 1,
    });

    await expect(client.sendRpcRequest('getTransaction', ['x'])).rejects.toThrow();
  });
});

// ── Reusable signer mock — StellarWalletAdapter (Freighter) ───────────────────

describe('StellarWalletAdapter — reusable Freighter signer mock (#1664)', () => {
  it('connectFreighter succeeds with the reusable connected mock', async () => {
    setupFreighterConnected();

    const adapter = new StellarWalletAdapter();
    const wallet = await adapter.connectFreighter();

    expect(wallet.type).toBe('freighter');
    expect(wallet.publicKey).toBe(VALID_PUBLIC_KEY);
    expect(wallet.isConnected).toBe(true);
  });

  it('signTransaction returns the signed XDR from the reusable signer mock', async () => {
    setupFreighterConnected();

    const adapter = new StellarWalletAdapter();
    await adapter.connectFreighter();
    const signed = await adapter.signTransaction('AAAAAQAAAAC...unsigned');

    expect(signed).toBe(SIGNED_XDR);
  });

  it('getWallet returns null before connecting', () => {
    const adapter = new StellarWalletAdapter();
    expect(adapter.getWallet()).toBeNull();
  });

  it('getWallet returns the wallet after a successful connect', async () => {
    setupFreighterConnected();

    const adapter = new StellarWalletAdapter();
    await adapter.connectFreighter();

    const wallet = adapter.getWallet();
    expect(wallet).not.toBeNull();
    expect(wallet!.publicKey).toBe(VALID_PUBLIC_KEY);
  });

  it('disconnect clears the stored wallet', async () => {
    setupFreighterConnected();

    const adapter = new StellarWalletAdapter();
    await adapter.connectFreighter();
    adapter.disconnect();

    expect(adapter.getWallet()).toBeNull();
  });
});

// ── Signing rejection ─────────────────────────────────────────────────────────

describe('StellarWalletAdapter — signing rejection (#1664)', () => {
  it('signTransaction throws when Freighter reports a user decline', async () => {
    setupFreighterRejected();

    const adapter = new StellarWalletAdapter();
    await adapter.connectFreighter();

    await expect(adapter.signTransaction('AAAAAQAAAAC...unsigned')).rejects.toThrow();
  });

  it('signTransaction throws when no wallet is connected', async () => {
    const adapter = new StellarWalletAdapter();
    await expect(adapter.signTransaction('AAAAAQAAAAC...unsigned')).rejects.toThrow(
      /no wallet connected/i,
    );
  });

  it('connectFreighter throws when Freighter is not available', async () => {
    mockIsConnected.mockRejectedValue(new Error('extension not found'));
    mockGetNetworkDetails.mockRejectedValue(new Error('extension not found'));

    const adapter = new StellarWalletAdapter();
    await expect(adapter.connectFreighter()).rejects.toThrow();
  });

  it('connectLobstr throws when no Lobstr provider is on the window', async () => {
    setLobstrWindow(false);

    const adapter = new StellarWalletAdapter();
    await expect(adapter.connectLobstr()).rejects.toThrow(/lobstr/i);
  });
});

// ── Network mismatch ──────────────────────────────────────────────────────────

describe('StellarWalletAdapter — network mismatch (#1664)', () => {
  it('connectFreighter throws when Freighter is set to Testnet instead of Mainnet', async () => {
    mockGetNetworkDetails.mockResolvedValue({
      networkPassphrase: TESTNET_PASSPHRASE,
      network: 'TESTNET',
      networkUrl: 'https://horizon-testnet.stellar.org',
      sorobanRpcUrl: undefined,
    });
    mockIsConnected.mockResolvedValue({ isConnected: true });

    const adapter = new StellarWalletAdapter();
    await expect(adapter.connectFreighter()).rejects.toThrow(/TESTNET|Testnet|Mainnet/i);
  });

  it('connectFreighter throws when Freighter is set to a custom network', async () => {
    mockGetNetworkDetails.mockResolvedValue({
      networkPassphrase: 'Custom Network ; January 2024',
      network: 'CUSTOM',
      networkUrl: 'https://custom-horizon.example.com',
      sorobanRpcUrl: undefined,
    });
    mockIsConnected.mockResolvedValue({ isConnected: true });

    const adapter = new StellarWalletAdapter();
    await expect(adapter.connectFreighter()).rejects.toThrow(/CUSTOM|Mainnet/i);
  });

  it('connectFreighter succeeds when getNetworkDetails returns an error (passphrase check skipped)', async () => {
    // When the extension returns an error for network details, the adapter
    // skips the passphrase check and proceeds to connection normally.
    mockGetNetworkDetails.mockResolvedValue({
      error: { code: 2, message: 'getNetworkDetails not supported' },
      networkPassphrase: '',
      network: '',
      networkUrl: '',
      sorobanRpcUrl: undefined,
    });
    mockIsConnected.mockResolvedValue({ isConnected: true });
    mockGetAddress.mockResolvedValue({ address: VALID_PUBLIC_KEY });
    mockRequestAccess.mockResolvedValue({ address: VALID_PUBLIC_KEY });

    const adapter = new StellarWalletAdapter();
    const wallet = await adapter.connectFreighter();

    expect(wallet.publicKey).toBe(VALID_PUBLIC_KEY);
  });
});

// ── Reusable Lobstr signer mock ───────────────────────────────────────────────

describe('StellarWalletAdapter — reusable Lobstr signer mock (#1664)', () => {
  it('connectLobstr succeeds with the reusable window.lobstr mock', async () => {
    setLobstrWindow(true);

    const adapter = new StellarWalletAdapter();
    const wallet = await adapter.connectLobstr();

    expect(wallet.type).toBe('lobstr');
    expect(wallet.publicKey).toBe(VALID_PUBLIC_KEY);
  });

  it('signTransaction via Lobstr returns the signed XDR', async () => {
    setLobstrWindow(true);

    const adapter = new StellarWalletAdapter();
    await adapter.connectLobstr();
    const signed = await adapter.signTransaction('AAAAAQAAAAC...unsigned');

    expect(signed).toBe(SIGNED_XDR);
  });

  it('connectLobstr throws when the provider rejects the connection', async () => {
    setLobstrWindow(true, {
      connect: vi.fn().mockRejectedValue(new Error('User rejected')),
    });

    const adapter = new StellarWalletAdapter();
    await expect(adapter.connectLobstr()).rejects.toThrow();
  });
});
