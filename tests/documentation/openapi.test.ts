// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const spec = parse(readFileSync('openapi.yaml', 'utf8'));
const methods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

// Inspect exports without initializing route modules or their external clients.
function exportedMethods(file: string) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  const names: string[] = [];
  for (const node of source.statements) {
    if (ts.isExportDeclaration(node)) {
      if (!node.isTypeOnly && node.exportClause && ts.isNamedExports(node.exportClause)) {
        names.push(...node.exportClause.elements.map((item) => item.name.text));
      }
    } else if (
      ts.canHaveModifiers(node) &&
      ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      if (ts.isFunctionDeclaration(node) && node.name) names.push(node.name.text);
      if (ts.isVariableStatement(node)) {
        names.push(...node.declarationList.declarations.map((item) => item.name.getText(source)));
      }
    }
  }
  return names.filter((name) => methods.has(name));
}

const handlers = new Set<string>();
for (const file of readdirSync('src/app/api', { recursive: true, encoding: 'utf8' })) {
  if (!file.endsWith(sep + 'route.ts')) continue;
  const path =
    '/api/' +
    dirname(file)
      .split(sep)
      .join('/')
      .replace(/\[([^\]]+)\]/g, '{$1}');
  for (const method of exportedMethods('src/app/api/' + file)) handlers.add(`${method} ${path}`);
}

const documented = new Set<string>();
for (const [path, operations] of Object.entries(spec.paths as Record<string, object>)) {
  for (const key of Object.keys(operations)) {
    const method = key.toUpperCase();
    if (methods.has(method)) documented.add(`${method} ${path}`);
  }
}

describe('Public API reference (#1582)', () => {
  it('covers public handlers, excluding admin and scheduled jobs', () => {
    expect(handlers).toContain('POST /api/v1/offramp/quote');
    const missing = [...handlers].filter(
      (operation) => !/ \/api\/(admin|cron)(\/|$)/.test(operation) && !documented.has(operation),
    );
    expect(missing.sort()).toEqual([]);
  });

  it('maps each documented operation back to a route export', () => {
    expect([...documented].filter((op) => !handlers.has(op)).sort()).toEqual([]);
  });

  it('shows authentication alternatives for the versioned quote endpoint', () => {
    expect(spec.paths['/api/v1/offramp/quote'].post.security).toEqual(
      expect.arrayContaining([{ ApiKeyHeader: [] }, { BearerAuth: [] }]),
    );
    expect(spec.components.securitySchemes.ApiKeyHeader).toMatchObject({
      in: 'header',
      name: 'X-API-Key',
    });
    expect(spec.components.securitySchemes.BearerAuth.scheme).toBe('bearer');
    expect(spec.info.description).toContain('X-API-Version: 1');
  });

  it('uses a supported error code and a readable example message', () => {
    const { error, message } = spec.components.schemas.Error.properties;
    expect(error.enum).toContain(error.example);
    expect(message.example).toMatch(/\S/);
  });
});
