import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (path: string) => readFileSync(join(process.cwd(), 'src', path), 'utf8');

describe('wallet loading boundary', () => {
  it('splits the interactive dashboard out of the landing page bundle', () => {
    const page = source('app/page.tsx');
    expect(page).toMatch(/dynamic\(\(\) => import\(['"]@\/components\/DashboardClient['"]\)/);
    expect(page).not.toMatch(/import DashboardClient from/);
  });

  it('loads the wallet modal only when the header needs it', () => {
    const header = source('components/Header.tsx');
    expect(header).not.toMatch(/import\s*\{\s*WalletModal\s*\}\s*from/);
    expect(header).toMatch(/import\(['"](?:\.\/WalletModal|@\/features\/wallet)['"]\)/);
  });

  it('keeps the wallet SDK out of the initial wallet module graph', () => {
    const adapter = source('lib/wallets/freighter.adapter.ts');
    expect(adapter).not.toMatch(/import\s+\*\s+as\s+freighterApi\s+from\s+['"]@stellar\/freighter-api['"]/);
    expect(adapter).toMatch(/import\(['"]@stellar\/freighter-api['"]\)/);
  });
});
