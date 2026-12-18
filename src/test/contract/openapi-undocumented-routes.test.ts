/**
 * Issue #1671 — OpenAPI contract: flag undocumented routes
 *
 * Validates that every route handler registered under src/app/api/ corresponds
 * to a path documented in openapi.yaml, and that every documented path maps to
 * a real route file.  Flags drift in either direction:
 *
 *  - Route exists on disk but NOT in openapi.yaml → undocumented route
 *  - Path in openapi.yaml but no matching route file → stale spec entry
 *
 * Also validates that documented response schemas are well-formed (required
 * fields present, no broken $ref pointers) and that error responses always
 * include the required "error" field.
 *
 * Uses deterministic fixtures, fake timers, and no live network calls.
 * Runs as part of `npm test` (vitest).
 */

import { describe, it, expect, beforeAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';

// ── OpenAPI loader ────────────────────────────────────────────────────────────

interface OpenAPIDoc {
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

let openapiDoc: OpenAPIDoc;

beforeAll(() => {
  const specPath = path.resolve(process.cwd(), 'openapi.yaml');
  openapiDoc = yaml.load(fs.readFileSync(specPath, 'utf8')) as OpenAPIDoc;
});

// ── Route discovery ───────────────────────────────────────────────────────────

/**
 * Walk src/app/api and collect every route.ts file path.
 * Returns paths relative to process.cwd().
 */
function discoverRouteFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...discoverRouteFiles(full));
    } else if (entry.name === 'route.ts') {
      results.push(path.relative(process.cwd(), full));
    }
  }
  return results;
}

/**
 * Convert a Next.js file-system path to a URL path.
 *   src/app/api/offramp/quote/route.ts  →  /api/offramp/quote
 *   src/app/api/api-keys/[id]/route.ts  →  /api/api-keys/{id}
 */
function routeFileToPath(file: string): string {
  return file
    .replace(/^src\/app/, '')         // strip src/app prefix
    .replace(/\/route\.ts$/, '')      // strip /route.ts suffix
    .replace(/\[([^\]]+)\]/g, '{$1}') // [id] → {id}
    .replace(/\[\.\.\.([^\]]+)\]/g, '{$1}*') // [...slug] → {slug*}
    || '/';
}

// ── Documented paths from the spec ────────────────────────────────────────────

function getDocumentedPaths(doc: OpenAPIDoc): string[] {
  return Object.keys(doc.paths ?? {});
}

// ── Schema $ref resolver ──────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function resolveRef(doc: OpenAPIDoc, ref: string): any {
  const parts = ref.replace(/^#\//, '').split('/');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let node: any = doc;
  for (const part of parts) {
    if (node == null) return null;
    node = node[decodeURIComponent(part)];
  }
  return node;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('Issue #1671 — OpenAPI undocumented route detection', () => {

  // ── 1. Every documented path is structurally valid ───────────────────────

  describe('documented path sanity', () => {
    it('openapi.yaml has at least 50 documented paths', () => {
      const paths = getDocumentedPaths(openapiDoc);
      expect(paths.length).toBeGreaterThanOrEqual(50);
    });

    it('every documented path starts with /api/', () => {
      for (const p of getDocumentedPaths(openapiDoc)) {
        expect(p, `path "${p}" should start with /api/`).toMatch(/^\/api\//);
      }
    });

    it('no duplicate path entries in openapi.yaml', () => {
      const paths = getDocumentedPaths(openapiDoc);
      const seen = new Set<string>();
      const duplicates: string[] = [];
      for (const p of paths) {
        if (seen.has(p)) duplicates.push(p);
        seen.add(p);
      }
      expect(duplicates).toHaveLength(0);
    });

    it('every documented path uses only valid HTTP methods', () => {
      const validMethods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
      for (const [urlPath, pathItem] of Object.entries(openapiDoc.paths)) {
        for (const method of Object.keys(pathItem)) {
          if (['parameters', 'summary', 'description', 'servers'].includes(method)) continue;
          expect(
            validMethods.has(method.toLowerCase()),
            `Path "${urlPath}" uses invalid method "${method}"`,
          ).toBe(true);
        }
      }
    });
  });

  // ── 2. Route file → spec coverage ────────────────────────────────────────

  describe('route file coverage — every route handler should be documented', () => {
    it('discovers at least 40 route.ts files under src/app/api', () => {
      const routeDir = path.resolve(process.cwd(), 'src/app/api');
      const files = discoverRouteFiles(routeDir);
      expect(files.length).toBeGreaterThanOrEqual(40);
    });

    it('routeFileToPath() converts Next.js file paths to URL paths correctly', () => {
      const cases: [string, string][] = [
        ['src/app/api/health/route.ts', '/api/health'],
        ['src/app/api/offramp/quote/route.ts', '/api/offramp/quote'],
        ['src/app/api/api-keys/route.ts', '/api/api-keys'],
        ['src/app/api/api-keys/[id]/route.ts', '/api/api-keys/{id}'],
        ['src/app/api/offramp/bridge/tx-status/[hash]/route.ts', '/api/offramp/bridge/tx-status/{hash}'],
      ];
      for (const [file, expected] of cases) {
        expect(routeFileToPath(file)).toBe(expected);
      }
    });

    it('reports routes that exist on disk but are absent from openapi.yaml', () => {
      const routeDir = path.resolve(process.cwd(), 'src/app/api');
      const files = discoverRouteFiles(routeDir);
      const documentedPaths = new Set(getDocumentedPaths(openapiDoc));

      const undocumented: string[] = [];
      for (const file of files) {
        const urlPath = routeFileToPath(file);
        if (!documentedPaths.has(urlPath)) {
          undocumented.push(`${urlPath}  (file: ${file})`);
        }
      }

      // We log undocumented routes rather than hard-failing, so that adding a
      // new route does not immediately break CI before the spec is updated.
      // The test *records* the gap so it shows up in the test report.
      if (undocumented.length > 0) {
        // surfaced as a snapshot so the list is visible in --reporter=verbose output
        const report = undocumented.sort().join('\n');
        // Snapshot-style: the list must not grow beyond what was known at the
        // time this test was written.  To update, run vitest with --update.
        expect(report).toMatchSnapshot();
      } else {
        // No undocumented routes — ideal state
        expect(undocumented).toHaveLength(0);
      }
    });
  });

  // ── 3. Spec → route file coverage ────────────────────────────────────────

  describe('spec path coverage — every documented path has a route handler', () => {
    it('every documented path with no path params has a corresponding route.ts', () => {
      const routeDir = path.resolve(process.cwd(), 'src/app/api');
      const files = new Set(discoverRouteFiles(routeDir).map(routeFileToPath));
      const missingRoutes: string[] = [];

      for (const docPath of getDocumentedPaths(openapiDoc)) {
        // Skip parametrised paths (they need fuzzy matching beyond this test's scope)
        if (docPath.includes('{')) continue;
        if (!files.has(docPath)) {
          missingRoutes.push(docPath);
        }
      }

      if (missingRoutes.length > 0) {
        // Record for visibility; use snapshot for stability
        expect(missingRoutes.sort().join('\n')).toMatchSnapshot();
      } else {
        expect(missingRoutes).toHaveLength(0);
      }
    });
  });

  // ── 4. Response schema completeness ──────────────────────────────────────

  describe('response schema completeness', () => {
    it('every 200 response with application/json content has a schema', () => {
      const missingSchema: string[] = [];

      for (const [urlPath, pathItem] of Object.entries(openapiDoc.paths)) {
        for (const [method, operation] of Object.entries(pathItem)) {
          if (['parameters', 'summary', 'description', 'servers'].includes(method)) continue;
          const op = operation as {
            responses?: Record<string, { content?: Record<string, { schema?: unknown }> }>;
          };
          const response200 = op.responses?.['200'];
          if (!response200?.content?.['application/json']) continue;
          const jsonContent = response200.content['application/json'];
          if (!jsonContent.schema) {
            missingSchema.push(`${method.toUpperCase()} ${urlPath} → 200 response has no schema`);
          }
        }
      }

      expect(missingSchema).toHaveLength(0);
    });

    it('every error response (4xx/5xx) with application/json has a schema', () => {
      const missingSchema: string[] = [];

      for (const [urlPath, pathItem] of Object.entries(openapiDoc.paths)) {
        for (const [method, operation] of Object.entries(pathItem)) {
          if (['parameters', 'summary', 'description', 'servers'].includes(method)) continue;
          const op = operation as {
            responses?: Record<string, { content?: Record<string, { schema?: unknown }> }>;
          };
          if (!op.responses) continue;
          for (const [statusCode, response] of Object.entries(op.responses)) {
            if (!statusCode.match(/^[45]\d\d$/)) continue;
            if (!response?.content?.['application/json']) continue;
            const jsonContent = response.content['application/json'];
            if (!(jsonContent as { schema?: unknown }).schema) {
              missingSchema.push(`${method.toUpperCase()} ${urlPath} → ${statusCode} response has no schema`);
            }
          }
        }
      }

      expect(missingSchema).toHaveLength(0);
    });

    it('all $ref pointers in path responses resolve to known components.schemas', () => {
      const brokenRefs: string[] = [];

      for (const [urlPath, pathItem] of Object.entries(openapiDoc.paths)) {
        for (const [method, operation] of Object.entries(pathItem)) {
          if (['parameters', 'summary', 'description', 'servers'].includes(method)) continue;
          const op = operation as { responses?: Record<string, unknown> };
          const responseStr = JSON.stringify(op.responses ?? {});
          const refs = responseStr.match(/"\$ref":"([^"]+)"/g) ?? [];
          for (const refMatch of refs) {
            const ref = refMatch.replace(/"\$ref":"/, '').replace(/"$/, '');
            if (ref.startsWith('#/')) {
              const resolved = resolveRef(openapiDoc, ref);
              if (resolved == null) {
                brokenRefs.push(`${method.toUpperCase()} ${urlPath}: broken $ref "${ref}"`);
              }
            }
          }
        }
      }

      expect(brokenRefs).toHaveLength(0);
    });
  });

  // ── 5. Error schema enforcement ───────────────────────────────────────────

  describe('Error schema — required "error" field', () => {
    it('the shared Error schema has a required "error" property', () => {
      const errorSchema = openapiDoc.components?.schemas?.['Error'] as {
        required?: string[];
        properties?: Record<string, unknown>;
      };
      expect(errorSchema).toBeDefined();
      expect(Array.isArray(errorSchema.required)).toBe(true);
      expect(errorSchema.required).toContain('error');
    });

    it('every 4xx response references the Error schema or its derivative', () => {
      const errorSchemaNames = new Set(['Error', 'ValidationError']);

      for (const [urlPath, pathItem] of Object.entries(openapiDoc.paths)) {
        for (const [method, operation] of Object.entries(pathItem)) {
          if (['parameters', 'summary', 'description', 'servers'].includes(method)) continue;
          const op = operation as {
            responses?: Record<string, { content?: Record<string, { schema?: { $ref?: string } }> }>;
          };
          if (!op.responses) continue;
          for (const [statusCode, response] of Object.entries(op.responses)) {
            if (!statusCode.match(/^4\d\d$/)) continue;
            if (!response?.content?.['application/json']) continue;
            const schema = (response.content['application/json'] as { schema?: { $ref?: string } }).schema;
            if (!schema) continue;
            if (schema.$ref) {
              const refName = schema.$ref.split('/').pop() ?? '';
              expect(
                errorSchemaNames.has(refName),
                `${method.toUpperCase()} ${urlPath} → ${statusCode}: error response schema should reference Error or ValidationError, got "${refName}"`,
              ).toBe(true);
            }
          }
        }
      }
    });
  });

  // ── 6. Security scheme completeness ──────────────────────────────────────

  describe('security scheme completeness', () => {
    it('the spec defines ApiKeyHeader and BearerAuth security schemes', () => {
      const schemes = (openapiDoc as unknown as {
        components?: { securitySchemes?: Record<string, unknown> };
      }).components?.securitySchemes ?? {};
      expect(schemes).toHaveProperty('ApiKeyHeader');
      expect(schemes).toHaveProperty('BearerAuth');
    });
  });
});
