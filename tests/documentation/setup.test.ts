import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');
const readme = read('README.md');
const setup = read('docs/local-dev-setup.md');
const guide = [readme, setup, read('docs/environment-variables.md')].join('\n');

describe('Developer setup (#1581)', () => {
  it('covers variables from both ProcessEnv and the sample configuration', () => {
    const declared = [...read('src/env.d.ts').matchAll(/^\s*([A-Z][A-Z0-9_]*)\??:/gm)];
    const sample = [...read('.env.example').matchAll(/^([A-Z][A-Z0-9_]*)=/gm)];
    expect(declared.length).toBeGreaterThan(0);
    expect(sample.length).toBeGreaterThan(0);
    const names = new Set([...declared, ...sample].map((match) => match[1]));
    const documented = new Set(guide.match(/\b[A-Z][A-Z0-9_]*\b/g));
    expect([...names].filter((name) => !documented.has(name))).toEqual([]);
  });

  it('walks through installation, local configuration and startup in order', () => {
    expect(readme).toMatch(/npm (?:ci|install)[\s\S]*cp .env.example .env.local[\s\S]*npm run dev/);
    expect(JSON.parse(read('package.json')).scripts.dev).toBeTruthy();
  });

  it('includes local WASM build and workspace test commands', () => {
    expect(setup).toMatch(/cargo build .*--target wasm32-\S+/);
    expect(setup).toContain('cargo test --workspace');
    expect(existsSync('contracts/Cargo.toml')).toBe(true);
  });

  it('gives a testnet identity and deployment command with resolvable scripts', () => {
    expect(setup).toContain('stellar keys generate --network testnet');
    expect(setup).toMatch(/(?:stellar contract deploy|\.\/scripts\/deploy-\S+).*testnet/);
    for (const [script] of setup.matchAll(/\.\/scripts\/[\w.-]+\.sh\b/g)) {
      expect(existsSync(script), `Missing setup script ${script}`).toBe(true);
    }
  });
});
