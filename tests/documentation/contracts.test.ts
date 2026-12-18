import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');
const architecture = read('docs/adr/ADR-012-contract-architecture.md');
const reference = [
  read('contracts/README.md'),
  architecture,
  read('docs/stellar-soroban-handbook.md'),
].join('\n');
const deployment = read('docs/deployment.md');
const members = read('contracts/Cargo.toml').match(/^members\s*=\s*\[([^\]]+)\]/m)?.[1] ?? '';
const crates = [...members.matchAll(/"([^"]+)"/g)].map((match) => match[1]);

describe('Soroban interface and operations (#1583)', () => {
  it('lists every public entrypoint under its owning contract', () => {
    expect(crates).toContain('escrow');
    const missing: string[] = [];
    for (const crate of crates) {
      const source = read(`contracts/${crate}/src/lib.rs`);
      if (!/^#\[contract\]/m.test(source)) continue;
      // Match rustfmt's top-level impl blocks, excluding public helper functions.
      const blocks = [...source.matchAll(/^#\[contractimpl\]\s*impl [^{]+\{([\s\S]*?)^\}/gm)];
      const methods = blocks.flatMap((block) => [...block[1].matchAll(/^\s*pub fn (\w+)\s*\(/gm)]);
      expect(methods.length, crate).toBeGreaterThan(0);
      const rows = reference
        .split('\n')
        .filter((line) => line.includes('`' + crate + '`') && line.startsWith('|'));
      for (const [, method] of methods) {
        const qualified = `${crate}::${method}`;
        if (
          !rows.some((row) => row.includes('`' + method + '`')) &&
          !reference.includes(qualified + '(') &&
          !reference.includes(qualified + '`')
        ) {
          missing.push(qualified);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('records settlement authority, permissionless refunds and escrow events', () => {
    expect(architecture).toMatch(/escrow.*\brelease\b.*settlement_authority/);
    expect(architecture).toMatch(/escrow.*\brefund\b.*permissionless/);
    for (const event of ['deposit', 'release', 'refund']) {
      expect(architecture).toContain(`event: ${event}`);
    }
  });

  it('references existing contracts in the deployment procedure', () => {
    expect(deployment).toMatch(/stellar contract upload[\s\S]*stellar contract deploy[\s\S]*init/);
    for (const [, path] of deployment.matchAll(/`(contracts\/[\w-]+)`/g)) {
      expect(existsSync(`${path}/Cargo.toml`), path).toBe(true);
    }
  });

  it('explains upgrade, migration and pause verification', () => {
    const runbook = [deployment, read('contracts/README.md')].join('\n');
    expect(runbook).toMatch(/schema_version[\s\S]*\bupgrade\b[\s\S]*\bmigrate\b/);
    expect(runbook).toMatch(/\bpause\b[\s\S]*\bis_paused\b[\s\S]*\bunpause\b/);
  });
});
