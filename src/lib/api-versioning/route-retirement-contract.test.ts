import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { NextRequest } from 'next/server';
import { authMiddleware } from '@/lib/middleware/auth';
import { registry } from './registry';

const apiDir = resolve(process.cwd(), 'src/app/api');
const v1OfframpDir = join(apiDir, 'v1/offramp');

function routeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name);
    return entry.isDirectory() ? routeFiles(file) : entry.name === 'route.ts' ? [file] : [];
  });
}

describe('API route retirement contract (#1620)', () => {
  it('keeps each public v1 offramp adapter backed by an existing legacy handler', () => {
    const adapters = routeFiles(v1OfframpDir);
    expect(adapters.length).toBeGreaterThan(0);

    for (const adapter of adapters) {
      const base = join(apiDir, 'offramp', relative(v1OfframpDir, adapter));
      expect(existsSync(base), `Missing handler for ${relative(apiDir, adapter)}`).toBe(true);
      expect(readFileSync(adapter, 'utf8')).toContain('withApiKeyAuth');
    }
  });

  it('keeps documented public versioned routes present in the route tree', () => {
    const contract = readFileSync(resolve(process.cwd(), 'openapi.yaml'), 'utf8');
    for (const path of ['/api/v1/offramp/quote', '/api/v1/health']) {
      expect(contract).toContain(`  ${path}:`);
      expect(existsSync(join(apiDir, path.slice('/api/'.length), 'route.ts'))).toBe(true);
    }
  });

  it('announces a successor when an unversioned route is requested', () => {
    const response = authMiddleware(new NextRequest('http://localhost/api/offramp/quote'));
    expect(response?.headers.get('Deprecation')).toBeTruthy();
    expect(response?.headers.get('Sunset')).toBeTruthy();
    expect(response?.headers.get('Link')).toContain('/api/v1/offramp/quote');
  });

  it('keeps only registered versions available to callers', () => {
    expect(registry.isKnown('v1')).toBe(true);
    const response = authMiddleware(new NextRequest('http://localhost/api/v999/offramp/quote'));
    expect(response?.status).toBe(404);
  });
});
