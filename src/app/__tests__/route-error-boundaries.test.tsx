/**
 * #1599 — Route-level error boundaries
 *
 * Acceptance criteria covered:
 *  - Add error and loading files to each route: every page route has a
 *    `loading` file (its own, or its nearest ancestor's) and an `error` file.
 *  - Report to Sentry with retry action: every route error boundary reports
 *    the error to Sentry and its "Try again" action calls `reset`.
 *  - Every page route covered: each page.tsx is protected by an error
 *    boundary in its own segment or an ancestor segment.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import * as Sentry from '@sentry/nextjs';

vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
}));

const APP_DIR = join(process.cwd(), 'src', 'app');

function findFiles(dir: string, name: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return findFiles(full, name);
    return entry === name ? [full] : [];
  });
}

/** Route segment directories (relative to src/app) that contain a page.tsx. */
const pageRoutes = findFiles(APP_DIR, 'page.tsx').map((file) => relative(APP_DIR, dirname(file)));

/** Walk from a route segment up to src/app, returning each directory on the way. */
function segmentChain(route: string): string[] {
  const parts = route === '' ? [] : route.split(/[\\/]/);
  const chain: string[] = [];
  for (let i = parts.length; i >= 0; i -= 1) {
    chain.push(join(APP_DIR, ...parts.slice(0, i)));
  }
  return chain;
}

describe('route coverage', () => {
  it('discovers the page routes', () => {
    expect(pageRoutes.length).toBeGreaterThan(0);
  });

  it.each(pageRoutes.map((r) => [r || '/']))(
    'route "%s" is protected by an error boundary',
    (label) => {
      const route = label === '/' ? '' : label;
      const protectedBy = segmentChain(route).some((dir) => existsSync(join(dir, 'error.tsx')));
      expect(protectedBy).toBe(true);
    },
  );

  it.each(pageRoutes.map((r) => [r || '/']))('route "%s" has a loading file', (label) => {
    const route = label === '/' ? '' : label;
    const hasLoading = segmentChain(route).some((dir) => existsSync(join(dir, 'loading.tsx')));
    expect(hasLoading).toBe(true);
  });
});

const routeErrorFiles = findFiles(APP_DIR, 'error.tsx');

describe.each(routeErrorFiles.map((file) => [relative(APP_DIR, file) || 'error.tsx', file]))(
  'error boundary %s',
  (_label, file) => {
    let ErrorBoundary: React.ComponentType<{
      error: Error & { digest?: string };
      reset: () => void;
    }>;

    beforeEach(async () => {
      vi.clearAllMocks();
      const mod = await import(/* @vite-ignore */ file);
      ErrorBoundary = mod.default;
    });

    it('reports the error to Sentry', async () => {
      const error = new Error('route exploded');
      render(<ErrorBoundary error={error} reset={vi.fn()} />);
      expect(Sentry.captureException).toHaveBeenCalledWith(error);
    });

    it('offers a retry action that calls reset', () => {
      const reset = vi.fn();
      render(<ErrorBoundary error={new Error('boom')} reset={reset} />);
      fireEvent.click(screen.getByRole('button', { name: /try again/i }));
      expect(reset).toHaveBeenCalledTimes(1);
    });
  },
);
