import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const routing = readFileSync('docs/adr/ADR-009-provider-abstraction-routing.md', 'utf8');
const settlement = readFileSync('docs/adr/ADR-014-offramp-settlement-flow.md', 'utf8');

describe('Off-ramp decisions (#1580)', () => {
  it('links bridge and payout routing decisions to the registry API', () => {
    const file = 'src/lib/offramp/adapters/provider-registry.ts';
    const registry = readFileSync(file, 'utf8');
    expect(routing).toContain(file);
    for (const method of [
      'registerBridge',
      'registerPayout',
      'getEligibleBridges',
      'getEligiblePayouts',
      'checkBridgeHealth',
      'checkPayoutHealth',
    ]) {
      expect(registry).toMatch(new RegExp(`^  (?:async )?${method}\\(`, 'm'));
      expect(routing).toContain(`${method}(`);
    }
  });

  it('traces bridge submission through fiat settlement and reconciliation', () => {
    expect(settlement).toMatch(/Allbridge.*Stellar.*Base.*Paycrest/i);
    expect(settlement).toMatch(
      /POST \/api\/offramp\/quote[\s\S]*POST \/api\/offramp\/execute-payout[\s\S]*POST \/api\/offramp\/bridge\/submit-soroban[\s\S]*POST \/api\/offramp\/paycrest\/order[\s\S]*POST \/api\/offramp\/reconciliation/,
    );
  });

  it.each(['timeout', 'refund', 'reverse'])('documents the %s recovery handler', (action) => {
    const path = `/api/offramp/${action}`;
    expect(settlement).toContain(`POST ${path}`);
    expect(readFileSync(`src/app${path}/route.ts`, 'utf8')).toMatch(
      /export (?:async )?function POST\b/,
    );
  });

  it('explains recovery when the bridge succeeds but payout creation fails', () => {
    expect(settlement).toMatch(/bridge_completed.*reconciliation.*refund/i);
  });
});
