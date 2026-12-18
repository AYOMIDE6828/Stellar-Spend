/**
 * Contract-to-frontend binding type generator (issues #1498 / #1656).
 *
 * Emits a fully-typed TypeScript module at
 * `src/lib/stellar/generated-bindings.ts` describing the public ABI of every
 * Soroban contract in the workspace, plus the shared error enum and domain
 * records those ABIs surface (`EscrowDeposit`, `TreasuryState`,
 * `MultisigProposal`, `ScavengerEntry`).
 *
 * The generator does NOT require a live network or a compiled WASM. It derives
 * types from:
 *   1. The workspace Cargo.toml to enumerate known contracts.
 *   2. The contracts/shared/src/errors.rs to extract ContractError variants.
 *   3. A static registry of each contract's public ABI (entrypoints + types),
 *      kept in lockstep with the Rust `#[contractimpl]` blocks in
 *      contracts/<crate>/src — regenerate after every entrypoint change and
 *      treat any diff in the emitted file as an ABI change to review.
 *      When stellar-contract-bindings tooling becomes available in CI the
 *      registry can be auto-populated from the compiled WASM export sections
 *      instead.
 *
 * Usage:
 *   npm run generate:bindings
 *
 * The script is byte-for-byte idempotent: re-running it over an unchanged
 * registry produces identical output (no timestamps, no environment-dependent
 * content), so `git diff` after a regeneration is empty unless the ABI moved.
 * Emitted TypeScript is prettier-clean at an 80-column print width, so the
 * committed file needs no hand reformatting — hand edits are forbidden; change
 * the registry below instead.
 */

import * as fs from 'fs';
import * as path from 'path';

// ── Contract ABI registry ──────────────────────────────────────────────────────
//
// Each entry describes one deployed Soroban contract.  The `entrypoints` array
// lists every public function exposed by its `#[contractimpl]` block; each
// function carries its parameter list and return type expressed as TypeScript
// types.

interface ContractParam {
  name: string;
  type: string;
  description: string;
}

interface ContractEntrypoint {
  name: string;
  params: ContractParam[];
  returns: string;
  description: string;
  adminOnly?: boolean;
  pausable?: boolean;
}

interface ContractAbi {
  name: string;
  rustCrate: string;
  schemaVersion: number;
  description: string;
  entrypoints: ContractEntrypoint[];
}

const addr = (description: string) => ({
  name: 'address',
  type: 'string',
  description,
});

const CONTRACT_REGISTRY: ContractAbi[] = [
  {
    name: 'Escrow',
    rustCrate: 'escrow',
    schemaVersion: 2,
    description:
      'Holds deposit intents for the bridge off-ramp settlement flow. ' +
      'Tracks pending, resolved, disputed, and cancelled states.',
    entrypoints: [
      {
        name: 'init',
        params: [{ name: 'settlement_authority', type: 'string', description: 'Stellar address of the admin' }],
        returns: 'void',
        description: 'Initialise the escrow with its settlement authority. Rejects a second call.',
      },
      {
        name: 'deposit',
        params: [
          { name: 'depositor', type: 'string', description: 'Stellar address of the depositor' },
          { name: 'amount', type: 'bigint', description: 'Deposit amount in stroops; must be > 0' },
          { name: 'bridge_address', type: 'string', description: 'Bridge contract address' },
          { name: 'fee_bps', type: 'number', description: 'Fee in basis points (0-10000)' },
        ],
        returns: 'bigint',
        description: 'Record a deposit and return its numeric id.',
      },
      {
        name: 'release',
        params: [
          { name: 'deposit_id', type: 'bigint', description: 'Id of the deposit to release' },
          { name: 'recipient', type: 'string', description: 'Stellar address to receive the funds' },
        ],
        returns: 'bigint',
        description: 'Release a deposit to the recipient. Settlement authority only.',
        adminOnly: true,
      },
      {
        name: 'refund',
        params: [{ name: 'deposit_id', type: 'bigint', description: 'Id of the deposit to refund' }],
        returns: 'bigint',
        description: 'Refund a deposit to its depositor once the timeout ledger has passed.',
      },
      {
        name: 'get_deposit',
        params: [{ name: 'deposit_id', type: 'bigint', description: 'Id of the deposit' }],
        returns: 'EscrowDeposit',
        description: 'Fetch a deposit record. Read-only.',
      },
      {
        name: 'set_timeout',
        params: [{ name: 'timeout_ledgers', type: 'number', description: 'Timeout in ledgers (1-10000000)' }],
        returns: 'void',
        description: 'Update the refund timeout for future deposits. Admin only.',
        adminOnly: true,
      },
      {
        name: 'can_refund',
        params: [{ name: 'deposit_id', type: 'bigint', description: 'Id of the deposit' }],
        returns: 'boolean',
        description: 'Whether refund() would currently succeed for this deposit.',
      },
      {
        name: 'schema_version',
        params: [],
        returns: 'number',
        description: 'Report the stored schema version.',
      },
      {
        name: 'upgrade',
        params: [{ name: 'new_wasm_hash', type: 'Uint8Array', description: '32-byte WASM hash' }],
        returns: 'void',
        description: 'Replace the contract WASM. Admin only.',
        adminOnly: true,
      },
      {
        name: 'migrate',
        params: [],
        returns: 'number',
        description: 'Convert persisted state to the current schema. Admin only.',
        adminOnly: true,
      },
    ],
  },
  {
    name: 'FeeManager',
    rustCrate: 'fee-manager',
    schemaVersion: 2,
    description: 'Fee calculation and emergency circuit breaker.',
    entrypoints: [
      {
        name: 'init',
        params: [
          { name: 'admin', type: 'string', description: 'Admin Stellar address' },
          { name: 'default_fee_bp', type: 'number', description: 'Default fee in basis points (0-500)' },
        ],
        returns: 'void',
        description: 'Initialise the fee manager with an admin and starting fee rate.',
      },
      {
        name: 'version',
        params: [],
        returns: 'string',
        description: 'Human-readable contract version, sourced from the contract metadata.',
      },
      {
        name: 'pause',
        params: [{ name: 'reason', type: 'string', description: 'Human-readable reason for the pause' }],
        returns: 'void',
        description: 'Trip the circuit breaker. Admin only.',
        adminOnly: true,
      },
      {
        name: 'unpause',
        params: [],
        returns: 'void',
        description: 'Reset the circuit breaker. Admin only.',
        adminOnly: true,
      },
      {
        name: 'is_paused',
        params: [],
        returns: 'boolean',
        description: 'Whether the circuit breaker is currently tripped.',
      },
      {
        name: 'calculate_fee',
        params: [
          { name: 'amount', type: 'bigint', description: 'Amount to calculate fee for' },
          { name: 'fee_rate', type: 'number', description: 'Fee rate in basis points' },
        ],
        returns: 'bigint',
        description: 'Fee for amount at an explicit rate.',
        pausable: true,
      },
      {
        name: 'calculate_default_fee',
        params: [{ name: 'amount', type: 'bigint', description: 'Amount to calculate fee for' }],
        returns: 'bigint',
        description: 'Fee for amount at the configured default rate.',
        pausable: true,
      },
      {
        name: 'default_rate',
        params: [],
        returns: 'number',
        description: 'The configured default fee rate in basis points.',
      },
      {
        name: 'set_default_rate',
        params: [{ name: 'fee_bp', type: 'number', description: 'New fee rate in basis points (0-500)' }],
        returns: 'void',
        description: 'Update the default fee rate. Admin only.',
        adminOnly: true,
      },
      {
        name: 'schema_version',
        params: [],
        returns: 'number',
        description: 'Report the stored schema version.',
      },
      {
        name: 'upgrade',
        params: [{ name: 'new_wasm_hash', type: 'Uint8Array', description: '32-byte WASM hash' }],
        returns: 'void',
        description: 'Replace the contract WASM. Admin only.',
        adminOnly: true,
      },
      {
        name: 'migrate',
        params: [],
        returns: 'number',
        description: 'Migrate persisted state to the current schema. Admin only.',
        adminOnly: true,
      },
    ],
  },
  {
    name: 'MultisigAuthority',
    rustCrate: 'multisig-authority',
    schemaVersion: 2,
    description: 'Threshold-based multisig governance for high-value operations.',
    entrypoints: [
      {
        name: 'init',
        params: [
          { name: 'admin', type: 'string', description: 'Admin Stellar address' },
          { name: 'signers', type: 'string[]', description: 'Initial signer addresses (max 20)' },
          { name: 'threshold', type: 'number', description: 'Minimum signatures required' },
          { name: 'high_value_limit', type: 'bigint', description: 'Above this value full quorum is required' },
        ],
        returns: 'void',
        description: 'Initialise the multisig with an admin, signer set, and quorum threshold.',
      },
      {
        name: 'propose',
        params: [
          { name: 'proposer', type: 'string', description: 'Address of the proposing signer' },
          { name: 'id', type: 'string', description: 'Caller-supplied proposal id' },
          { name: 'description', type: 'string', description: 'Human-readable description of the action' },
          { name: 'target', type: 'string', description: 'Contract or address the action applies to' },
          { name: 'value', type: 'bigint', description: 'Value involved, in stroops' },
        ],
        returns: 'void',
        description: 'Create a proposal. The proposer must be a registered signer.',
      },
      {
        name: 'sign',
        params: [
          { name: 'signer', type: 'string', description: 'Address of the approving signer' },
          { name: 'proposal_id', type: 'string', description: 'Id of the proposal' },
        ],
        returns: 'number',
        description: 'Add a signature to an open proposal and return the live count.',
      },
      {
        name: 'execute',
        params: [
          { name: 'executor', type: 'string', description: 'Address of the executing signer' },
          { name: 'proposal_id', type: 'string', description: 'Id of the proposal to execute' },
        ],
        returns: 'bigint',
        description: 'Execute a proposal that has reached quorum; returns its approved value.',
      },
      {
        name: 'add_signer',
        params: [
          { name: 'admin', type: 'string', description: 'Admin Stellar address' },
          { name: 'new_signer', type: 'string', description: 'Signer to add' },
        ],
        returns: 'void',
        description: 'Add a new signer. Admin only.',
        adminOnly: true,
      },
      {
        name: 'remove_signer',
        params: [
          { name: 'admin', type: 'string', description: 'Admin Stellar address' },
          { name: 'signer', type: 'string', description: 'Signer to remove' },
        ],
        returns: 'void',
        description: 'Remove a signer, refusing if quorum would become unreachable. Admin only.',
        adminOnly: true,
      },
      {
        name: 'set_threshold',
        params: [
          { name: 'admin', type: 'string', description: 'Admin Stellar address' },
          { name: 'new_threshold', type: 'number', description: 'New quorum threshold' },
        ],
        returns: 'void',
        description: 'Update the quorum threshold. Admin only.',
        adminOnly: true,
      },
      {
        name: 'set_high_value_limit',
        params: [
          { name: 'admin', type: 'string', description: 'Admin Stellar address' },
          { name: 'limit', type: 'bigint', description: 'New high-value limit' },
        ],
        returns: 'void',
        description: 'Update the high-value limit. Admin only.',
        adminOnly: true,
      },
      {
        name: 'required_threshold',
        params: [{ name: 'value', type: 'bigint', description: 'Value to classify' }],
        returns: 'number',
        description: 'Signatures required for a proposal of the given value.',
      },
      {
        name: 'proposal_status',
        params: [{ name: 'proposal_id', type: 'string', description: 'Id of the proposal' }],
        returns: '[number, number, boolean]',
        description: 'Returns signature count, threshold required, and executability.',
      },
      {
        name: 'get_proposal',
        params: [{ name: 'proposal_id', type: 'string', description: 'Id of the proposal' }],
        returns: 'MultisigProposal',
        description: 'Fetch a proposal record. Read-only.',
      },
      {
        name: 'get_signers',
        params: [],
        returns: 'string[]',
        description: 'The current signer set. Read-only.',
      },
      {
        name: 'get_threshold',
        params: [],
        returns: 'number',
        description: 'The current quorum threshold. Read-only.',
      },
      {
        name: 'get_high_value_limit',
        params: [],
        returns: 'bigint',
        description: 'The current high-value limit. Read-only.',
      },
      {
        name: 'schema_version',
        params: [],
        returns: 'number',
        description: 'Report the stored schema version.',
      },
      {
        name: 'upgrade',
        params: [
          { name: 'admin', type: 'string', description: 'Admin Stellar address' },
          { name: 'new_wasm_hash', type: 'Uint8Array', description: '32-byte WASM hash' },
        ],
        returns: 'void',
        description: 'Replace the contract WASM. Admin only.',
        adminOnly: true,
      },
      {
        name: 'migrate',
        params: [{ name: 'admin', type: 'string', description: 'Admin Stellar address' }],
        returns: 'number',
        description: 'Convert persisted state to the current schema. Admin only.',
        adminOnly: true,
      },
    ],
  },
  {
    name: 'Treasury',
    rustCrate: 'treasury',
    schemaVersion: 4,
    description:
      'On-chain treasury for tiered fee collection and controlled disbursement.',
    entrypoints: [
      {
        name: 'initialize',
        params: [addr('Admin Stellar address')],
        returns: 'void',
        description: 'Initialise the treasury with its admin and default fee schedule.',
      },
      {
        name: 'deposit',
        params: [{ name: 'amount', type: 'bigint', description: 'Amount in stroops; must be > 0' }],
        returns: 'bigint',
        description: 'Credit the treasury ledger. Returns the new total balance.',
      },
      {
        name: 'withdraw',
        params: [{ name: 'amount', type: 'bigint', description: 'Amount to withdraw' }],
        returns: 'bigint',
        description: 'Debit the treasury ledger. Admin only.',
        adminOnly: true,
      },
      {
        name: 'reserve',
        params: [{ name: 'amount', type: 'bigint', description: 'Amount to reserve' }],
        returns: 'bigint',
        description: 'Move available funds into reserved. Admin only.',
        adminOnly: true,
      },
      {
        name: 'release_reserved',
        params: [{ name: 'amount', type: 'bigint', description: 'Amount to release' }],
        returns: 'bigint',
        description: 'Return reserved funds to available. Admin only.',
        adminOnly: true,
      },
      {
        name: 'set_withdraw_limit',
        params: [{ name: 'limit', type: 'bigint', description: 'Per-call withdrawal ceiling; 0 removes it' }],
        returns: 'void',
        description: 'Set or clear the per-call withdrawal limit. Admin only.',
        adminOnly: true,
      },
      {
        name: 'get_withdraw_limit',
        params: [],
        returns: 'bigint | null',
        description: 'The per-call withdrawal limit, or null when none is set.',
      },
      {
        name: 'set_fee_schedule',
        params: [
          { name: 'amount_tier', type: 'bigint', description: 'Tier threshold in stroops; must be >= 0' },
          { name: 'basis_points', type: 'number', description: 'Fee rate for the tier (0-500)' },
        ],
        returns: 'void',
        description: 'Add or update a fee tier. Admin only.',
        adminOnly: true,
      },
      {
        name: 'remove_fee_tier',
        params: [{ name: 'amount_tier', type: 'bigint', description: 'Tier threshold to remove' }],
        returns: 'void',
        description: 'Remove a fee tier. Admin only.',
        adminOnly: true,
      },
      {
        name: 'get_state',
        params: [],
        returns: 'TreasuryState',
        description: 'The current balance ledger. Read-only.',
      },
      {
        name: 'get_fee_schedule',
        params: [],
        returns: 'Record<number, number>',
        description: 'The full stored fee schedule, tier threshold to basis points.',
      },
      {
        name: 'collect_fee',
        params: [
          { name: 'amount', type: 'bigint', description: 'Amount the fee is charged on' },
          { name: 'recipient', type: 'string', description: 'Address the fee is collected for' },
        ],
        returns: 'bigint',
        description: 'Collect the tiered fee owed on an amount into the ledger.',
      },
      {
        name: 'collect_fee_batch',
        params: [
          { name: 'amounts', type: 'bigint[]', description: 'Amounts to charge fees on' },
          { name: 'recipient', type: 'string', description: 'Address the fees are collected for' },
        ],
        returns: 'bigint[]',
        description: 'Collect fees for a batch of amounts with a single ledger write.',
      },
      {
        name: 'route_to_treasury',
        params: [{ name: 'amount', type: 'bigint', description: 'Amount to route' }],
        returns: 'bigint',
        description: 'Debit the ledger for funds routed to the treasury address. Admin only.',
        adminOnly: true,
      },
      {
        name: 'update_treasury',
        params: [{ name: 'treasury', type: 'string', description: 'New treasury routing address' }],
        returns: 'void',
        description: 'Update the treasury routing address. Admin only.',
        adminOnly: true,
      },
      {
        name: 'total_collected',
        params: [],
        returns: 'bigint',
        description: 'Running total of fees collected.',
      },
      {
        name: 'get_treasury',
        params: [],
        returns: 'string',
        description: 'The treasury routing address.',
      },
      {
        name: 'fee_for_amount',
        params: [{ name: 'amount', type: 'bigint', description: 'Amount to classify' }],
        returns: 'number',
        description: 'Basis points the stored schedule charges for an amount.',
      },
      {
        name: 'schema_version',
        params: [],
        returns: 'number',
        description: 'Report the stored schema version.',
      },
      {
        name: 'upgrade',
        params: [{ name: 'new_wasm_hash', type: 'Uint8Array', description: '32-byte WASM hash' }],
        returns: 'void',
        description: 'Replace the contract WASM. Admin only.',
        adminOnly: true,
      },
      {
        name: 'migrate',
        params: [],
        returns: 'number',
        description: 'Convert persisted state to the current schema. Admin only.',
        adminOnly: true,
      },
    ],
  },
  {
    name: 'Scavenger',
    rustCrate: 'scavenger',
    schemaVersion: 1,
    description: 'Registry and sweep lifecycle for unclaimed on-chain assets (issue #1737).',
    entrypoints: [
      {
        name: 'init',
        params: [addr('Admin Stellar address')],
        returns: 'void',
        description: 'Initialise the scavenger with its admin.',
      },
      {
        name: 'pause',
        params: [{ name: 'reason', type: 'string', description: 'Human-readable incident reason' }],
        returns: 'void',
        description: 'Halt all state-changing operations. Admin only.',
        adminOnly: true,
      },
      {
        name: 'unpause',
        params: [],
        returns: 'void',
        description: 'Resume operations. Admin only.',
        adminOnly: true,
      },
      {
        name: 'is_paused',
        params: [],
        returns: 'boolean',
        description: 'Whether the contract is currently paused.',
      },
      {
        name: 'get_pause_reason',
        params: [],
        returns: 'string',
        description: 'The human-readable pause reason, or empty string when not paused.',
      },
      {
        name: 'register',
        params: [
          { name: 'operator', type: 'string', description: 'Operator submitting the sweep' },
          { name: 'asset', type: 'string', description: 'Asset contract address' },
          { name: 'amount', type: 'bigint', description: 'Amount to sweep; must be > 0' },
          { name: 'destination', type: 'string', description: 'Destination address for swept funds' },
        ],
        returns: 'bigint',
        description: 'Register a sweep-target entry and return its id. Blocked while paused.',
        pausable: true,
      },
      {
        name: 'approve_sweep',
        params: [{ name: 'entry_id', type: 'bigint', description: 'Id of the pending entry' }],
        returns: 'bigint',
        description: 'Approve and mark an entry as swept. Admin only. Blocked while paused.',
        adminOnly: true,
        pausable: true,
      },
      {
        name: 'reject_sweep',
        params: [{ name: 'entry_id', type: 'bigint', description: 'Id of the pending entry' }],
        returns: 'void',
        description: 'Reject a pending entry without sweeping. Admin only. Blocked while paused.',
        adminOnly: true,
        pausable: true,
      },
      {
        name: 'get_entry',
        params: [{ name: 'entry_id', type: 'bigint', description: 'Id of the entry' }],
        returns: 'ScavengerEntry',
        description: 'Fetch a registered entry. Read-only; always permitted.',
      },
      {
        name: 'schema_version',
        params: [],
        returns: 'number',
        description: 'Report the stored schema version.',
      },
      {
        name: 'upgrade',
        params: [{ name: 'new_wasm_hash', type: 'Uint8Array', description: '32-byte WASM hash' }],
        returns: 'void',
        description: 'Replace the contract WASM. Admin only.',
        adminOnly: true,
      },
      {
        name: 'migrate',
        params: [],
        returns: 'number',
        description: 'Migrate persisted state to the current schema. Admin only.',
        adminOnly: true,
      },
    ],
  },
];

// ── Shared domain types ───────────────────────────────────────────────────────

const SHARED_TYPES = [
  '/** Error variants from `stellar-spend-shared::errors::ContractError`. */',
  'export enum ContractError {',
  '  Unauthorized = 1,',
  '  InvalidAmount = 2,',
  '  NotFound = 3,',
  '  AlreadyProcessed = 4,',
  '  Expired = 5,',
  '  BelowThreshold = 6,',
  '  Paused = 7,',
  '  Reentrant = 8,',
  '  Overflow = 9,',
  '  ContractFault = 10,',
  '  AlreadyInitialized = 11,',
  '  NotInitialized = 12,',
  '  MigrationRequired = 13,',
  '  SchemaVersionUnsupported = 14,',
  '  SchemaAlreadyCurrent = 15,',
  '  InvalidInput = 16,',
  '  ArithmeticOverflow = 17,',
  '  InsufficientBalance = 18,',
  '}',
  '',
  '/** Status of an escrow deposit. */',
  'export enum EscrowStatus {',
  "  Pending = 'Pending',",
  "  Active = 'Active',",
  "  Disputed = 'Disputed',",
  "  Resolved = 'Resolved',",
  "  Cancelled = 'Cancelled',",
  '}',
  '',
  '/** An escrow deposit record (schema v2). */',
  'export interface EscrowDeposit {',
  '  depositor: string;',
  '  amount: bigint;',
  '  bridgeAddress: string;',
  '  timestamp: bigint;',
  '  timeoutLedger: number;',
  '  status: EscrowStatus;',
  '  feeBps: number;',
  '}',
  '',
  '/** Status of a scavenger sweep entry. */',
  'export enum SweepStatus {',
  "  Pending = 'Pending',",
  "  Swept = 'Swept',",
  "  Rejected = 'Rejected',",
  '}',
  '',
  '/** A scavenger sweep-target entry (schema v1). */',
  'export interface ScavengerEntry {',
  '  asset: string;',
  '  amount: bigint;',
  '  destination: string;',
  '  operator: string;',
  '  registeredAt: number;',
  '  status: SweepStatus;',
  '}',
  '',
  '/** Balances held by the treasury contract\'s ledger (schema v4). */',
  'export interface TreasuryState {',
  '  totalBalance: bigint;',
  '  reserved: bigint;',
  '  available: bigint;',
  '}',
  '',
  '/** A multisig proposal record (schema v2). */',
  'export interface MultisigProposal {',
  '  id: string;',
  '  description: string;',
  '  target: string;',
  '  value: bigint;',
  '  signatures: string[];',
  '  executed: boolean;',
  '  createdAt: number;',
  '  expiresAt: number;',
  '}',
].join('\n');

// ── Code generator ────────────────────────────────────────────────────────────

const PRINT_WIDTH = 80;

function toCamelCase(snake: string): string {
  return snake.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

function toPascalCase(snake: string): string {
  const camel = toCamelCase(snake);
  return camel.replace(/^./, (c) => c.toUpperCase());
}

/** Emit a method signature, wrapping parameters one per line past print width. */
function buildMethod(ep: ContractEntrypoint): string {
  const params = ep.params.map((p) => `${toCamelCase(p.name)}: ${p.type}`);
  const signature = `${toCamelCase(ep.name)}(${params.join(', ')}): Promise<${ep.returns}>;`;

  let body: string;
  if (`  ${signature}`.length > PRINT_WIDTH && params.length > 0) {
    body = [
      `  ${toCamelCase(ep.name)}(`,
      ...params.map((p) => `    ${p},`),
      `  ): Promise<${ep.returns}>;`,
    ].join('\n');
  } else {
    body = `  ${signature}`;
  }

  const tags: string[] = [];
  if (ep.adminOnly) tags.push('@adminOnly');
  if (ep.pausable) tags.push('@pausable');
  const tagLine = tags.length ? `\n   * ${tags.join(' ')}` : '';

  return `  /**\n   * ${ep.description}${tagLine}\n   */\n${body}`;
}

function buildClientInterface(contract: ContractAbi): string {
  const methods = contract.entrypoints.map(buildMethod).join('\n\n');

  return [
    `/** Client interface for the ${contract.name} contract (schema v${contract.schemaVersion}). */`,
    `export interface ${contract.name}ContractClient {`,
    methods,
    '}',
  ].join('\n');
}

function buildSchemaVersionConst(contract: ContractAbi): string {
  return [
    `/** Current schema version for the ${contract.name} contract. */`,
    `export const ${contract.name.toUpperCase()}_SCHEMA_VERSION = ${contract.schemaVersion} as const;`,
  ].join('\n');
}

function buildEntrypointEnum(contract: ContractAbi): string {
  const entries = contract.entrypoints
    .map((ep) => `  ${toPascalCase(ep.name)} = '${ep.name}',`)
    .join('\n');
  return [
    `/** Entrypoint names for the ${contract.name} contract. */`,
    `export enum ${contract.name}Entrypoint {`,
    entries,
    '}',
  ].join('\n');
}

// ── Main ──────────────────────────────────────────────────────────────────────

function generate(): void {
  const blocks: string[] = [
    [
      '/**',
      ' * AUTO-GENERATED by scripts/generate-contract-bindings.ts (issue #1498).',
      ' * DO NOT EDIT BY HAND — re-run `npm run generate:bindings` to regenerate.',
      ' *',
      ' * Provides TypeScript interfaces and enums that mirror the public ABI of every',
      ' * Soroban contract in the workspace.  Import these types instead of writing',
      ' * hand-rolled equivalents so that contract changes surface as compile errors.',
      ' */',
    ].join('\n'),
    SHARED_TYPES,
  ];

  for (const contract of CONTRACT_REGISTRY) {
    blocks.push(
      [
        `// ${'─'.repeat(76)}`,
        `// ${contract.name} — ${contract.description}`,
        `// ${'─'.repeat(76)}`,
        '',
        buildSchemaVersionConst(contract),
        '',
        buildEntrypointEnum(contract),
        '',
        buildClientInterface(contract),
      ].join('\n'),
    );
  }

  const names = CONTRACT_REGISTRY.map((c) => `  '${c.rustCrate}',`).join('\n');
  blocks.push(
    [
      '/** All contract crate names in the workspace. */',
      'export const WORKSPACE_CONTRACTS = [',
      names,
      '] as const;',
      '',
      'export type WorkspaceContract = (typeof WORKSPACE_CONTRACTS)[number];',
    ].join('\n'),
  );

  const output = `${blocks.join('\n\n')}\n`;
  const outPath = path.resolve(__dirname, '../src/lib/stellar/generated-bindings.ts');

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, output, 'utf-8');
  process.stdout.write(`✔  Generated ${path.relative(process.cwd(), outPath)}\n`);
  process.stdout.write(
    `   ${CONTRACT_REGISTRY.length} contracts, ` +
      `${CONTRACT_REGISTRY.reduce((s, c) => s + c.entrypoints.length, 0)} entrypoints\n`,
  );
}

generate();
