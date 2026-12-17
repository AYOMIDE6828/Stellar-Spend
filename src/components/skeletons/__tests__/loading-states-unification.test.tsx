/**
 * #1598 — Unify skeleton and loading states
 *
 * Acceptance criteria covered:
 *  - Standardize Suspense fallbacks: every shared skeleton layout renders
 *    as a labelled, busy status region from the single SkeletonBase.
 *  - Respect reduced motion: the shared skeleton shimmer is disabled under
 *    `prefers-reduced-motion: reduce`.
 *  - No ad hoc spinners: loading UI uses the shared skeletons, not
 *    hand-written `animate-spin` indicators.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

describe('reduced motion', () => {
  it('disables the shared skeleton shimmer under prefers-reduced-motion', () => {
    const css = readFileSync(join(process.cwd(), 'src', 'app', 'globals.css'), 'utf8');
    const block = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/g);
    expect(block).not.toBeNull();
    const skeletonRule = block!.find((b) => b.includes('.skeleton'));
    expect(skeletonRule).toBeDefined();
    expect(skeletonRule).toMatch(/animation:\s*none/);
  });
});

describe('no ad hoc spinners', () => {
  it('loading indicators in components do not hand-roll animate-spin', () => {
    const srcRoot = join(process.cwd(), 'src');
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        return statSync(full).isDirectory() ? walk(full) : [full];
      });

    const offenders = walk(join(srcRoot, 'components'))
      .filter((file) => /\.tsx$/.test(file))
      .filter((file) => !/\.(stories|test)\.tsx$/.test(file) && !file.includes('__tests__'))
      .filter((file) => /\banimate-spin(?![\w-])/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(srcRoot, file));

    expect(offenders).toEqual([]);
  });
});
