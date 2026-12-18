import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

it('requires consumers outside the wallet feature to use its public entry point', () => {
  const src = path.resolve('src');
  const wallet = path.join(src, 'features', 'wallet');
  const files = ts.sys.readDirectory(
    src,
    ['.ts', '.tsx'],
    ['features/wallet/**', '**/__tests__/**', '**/*.test.*', '**/*.spec.*'],
  );
  const violations: string[] = [];

  for (const file of files) {
    // Read import and re-export specifiers without executing application modules.
    const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
    for (const { fileName: specifier } of importedFiles) {
      if (!specifier.startsWith('@/') && !specifier.startsWith('.')) continue;
      const target = specifier.startsWith('@/')
        ? path.resolve(src, specifier.slice(2))
        : path.resolve(path.dirname(file), specifier);
      if (
        target.startsWith(wallet + path.sep) &&
        !/^index(?:\.tsx?)?$/.test(path.relative(wallet, target))
      ) {
        violations.push(`${path.relative(src, file)} imports ${specifier}`);
      }
    }
  }

  expect(files.length).toBeGreaterThan(0);
  expect(violations).toEqual([]);
});
