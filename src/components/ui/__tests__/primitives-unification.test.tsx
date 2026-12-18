/**
 * #1597 — Unify primitives in ui and design-system
 *
 * Acceptance criteria covered:
 *  - Inventory: `ui` and `design-system` barrels expose one Button implementation.
 *  - Single Button and Input implementation (no duplicate definitions outside `ui/`).
 *  - Variant API: consumers pick looks through `variant` / `size` / `inputSize`.
 *  - Public props stay compatible: ARIA and className passthrough keep working.
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as designSystem from '@/components/design-system';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { buttonVariants } from '@/components/ui/Button';
import { inputVariants } from '@/components/ui/Input';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe('single primitive implementation', () => {
  it('design-system re-exports the same Button as the ui primitive', () => {
    expect(designSystem.Button).toBe(Button);
  });

  it('ui primitives expose their variant helpers', () => {
    expect(typeof buttonVariants).toBe('function');
    expect(typeof inputVariants).toBe('function');
  });

  it('ui barrel re-exports only modules that exist on disk', () => {
    const uiDir = join(process.cwd(), 'src', 'components', 'ui');
    const barrel = readFileSync(join(uiDir, 'index.ts'), 'utf8');
    const localSpecifiers = [
      ...new Set([...barrel.matchAll(/from\s+'(\.\/[^']+)'/g)].map((m) => m[1])),
    ];
    const missing = localSpecifiers.filter((spec) => {
      const base = join(uiDir, spec);
      return !['.ts', '.tsx', '/index.ts', '/index.tsx'].some((ext) => {
        try {
          return statSync(base + ext).isFile();
        } catch {
          return false;
        }
      });
    });
    expect(missing).toEqual([]);
  });

  it('no other module outside ui/ declares its own Button or Input component', () => {
    const srcRoot = join(process.cwd(), 'src');
    const offenders = walk(srcRoot)
      .filter((file) => /\.(tsx?|jsx?)$/.test(file))
      .filter((file) => !/\.(stories|test)\./.test(file) && !file.includes('__tests__'))
      .filter((file) => !relative(srcRoot, file).startsWith(join('components', 'ui')))
      .filter((file) => {
        const source = readFileSync(file, 'utf8');
        return /export\s+(function|const)\s+(Button|Input)\b/.test(source);
      })
      .map((file) => relative(srcRoot, file));

    expect(offenders).toEqual([]);
  });
});

describe('Button variant API', () => {
  it.each([
    ['primary', 'bg-blue-600'],
    ['secondary', 'bg-gray-200'],
    ['danger', 'bg-red-600'],
    ['ghost', 'bg-transparent'],
  ])('maps variant "%s" to %s', (variant, expectedClass) => {
    render(<Button variant={variant as 'primary'}>Go</Button>);
    expect(screen.getByRole('button', { name: 'Go' })).toHaveClass(expectedClass);
  });

  it('maps size "lg" to the large padding scale', () => {
    render(<Button size="lg">Big</Button>);
    expect(screen.getByRole('button', { name: 'Big' })).toHaveClass('px-6', 'py-3');
  });

  it('defaults to type="button" so it does not submit enclosing forms', () => {
    render(<Button>Plain</Button>);
    expect(screen.getByRole('button', { name: 'Plain' })).toHaveAttribute('type', 'button');
  });

  it('uses ariaLabel as the accessible name for icon-only buttons', () => {
    render(<Button ariaLabel="Close dialog">×</Button>);
    expect(screen.getByRole('button', { name: 'Close dialog' })).toBeInTheDocument();
  });

  it('keeps a caller-supplied aria-label working', () => {
    render(<Button aria-label="Save draft">Save</Button>);
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeInTheDocument();
  });

  it('marks loading buttons busy and disabled', () => {
    render(<Button isLoading>Submit</Button>);
    const button = screen.getByRole('button');
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('Input variant API', () => {
  it('maps inputSize "lg" to the large size scale', () => {
    render(<Input aria-label="amount" inputSize="lg" />);
    expect(screen.getByLabelText('amount')).toHaveClass('px-4', 'py-3', 'text-lg');
  });

  it('merges caller className with the variant classes', () => {
    render(<Input aria-label="memo" className="custom-field" />);
    const input = screen.getByLabelText('memo');
    expect(input).toHaveClass('custom-field', 'w-full');
  });
});
