import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = path.resolve(__dirname, '../../..');
const components = path.join(root, 'src/components');
const extensions = ['.ts', '.tsx', '.js', '.jsx'];

function walk(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(file) : [file];
  });
}

function resolvesFrom(story: string, specifier: string): boolean {
  const target = path.resolve(path.dirname(story), specifier);
  return [target, ...extensions.map((ext) => target + ext),
    ...extensions.map((ext) => path.join(target, `index${ext}`))].some(existsSync);
}

describe('component story references (#1613)', () => {
  it('has no stories importing a removed local component', () => {
    const missing: string[] = [];
    const stories = walk(components).filter((file) => /\.stories\.[jt]sx?$/.test(file));
    expect(stories.length).toBeGreaterThan(0);

    for (const story of stories) {
      const source = ts.createSourceFile(story, readFileSync(story, 'utf8'),
        ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      for (const statement of source.statements) {
        if (!ts.isImportDeclaration(statement)) continue;
        const specifier = statement.moduleSpecifier;
        if (!ts.isStringLiteral(specifier) || !specifier.text.startsWith('.')) continue;
        if (!resolvesFrom(story, specifier.text)) {
          missing.push(`${path.relative(root, story)} -> ${specifier.text}`);
        }
      }
    }

    expect(missing).toEqual([]);
  });

  it('keeps shared components visible to knip', () => {
    const config = JSON.parse(readFileSync(path.join(root, 'knip.json'), 'utf8')) as {
      project: string[];
      ignore: string[];
    };
    expect(config.project).toContain('src/**/*.{ts,tsx}');
    expect(config.ignore).not.toContain('src/components/**');
  });
});
