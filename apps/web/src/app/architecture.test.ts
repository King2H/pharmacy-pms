/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Which features each feature may use (ADR-0015): the same direction as the API modules. A feature that
 * adds to another's page (pricing and stock on the product page) is composed in the app layer instead.
 */
const ALLOWED: Record<string, readonly string[]> = {
  auth: [],
  admin: ['auth'],
  home: ['auth', 'shifts'],
  catalogue: ['auth'],
  pricing: ['auth', 'catalogue'],
  inventory: ['auth', 'catalogue'],
  suppliers: ['auth'],
  purchasing: ['auth', 'catalogue', 'inventory', 'suppliers'],
  payables: ['auth', 'suppliers'],
  customers: ['auth'],
  patients: ['auth', 'catalogue'],
  prescribers: ['auth'],
  prescriptions: ['auth', 'catalogue', 'patients', 'prescribers'],
  registers: ['catalogue', 'patients'],
  finance: ['auth'],
  expenses: ['auth', 'shifts'],
  receivables: ['auth', 'customers', 'finance', 'shifts'],
  shifts: ['auth'],
  system: [],
  tax: ['auth', 'shifts'],
  pnl: ['auth', 'shifts'],
  reports: ['auth', 'shifts'],
  sales: ['auth', 'catalogue', 'customers', 'finance', 'patients', 'prescriptions', 'shifts'],
};

const featuresDir = resolve(__dirname, '../features');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function dependencies(feature: string): Set<string> {
  const used = new Set<string>();
  for (const file of sourceFiles(join(featuresDir, feature))) {
    for (const [, path] of readFileSync(file, 'utf8').matchAll(/from '(\.[^']+)'/g)) {
      const target = /\/features\/([^/]+)\//.exec(resolve(join(file, '..'), path!));
      if (target && target[1] !== feature) used.add(target[1]!);
    }
  }
  return used;
}

function hasCycle(graph: Record<string, readonly string[]>): boolean {
  const done = new Set<string>();
  const visit = (node: string, path: Set<string>): boolean => {
    if (path.has(node)) return true;
    if (done.has(node)) return false;
    const found = (graph[node] ?? []).some((next) => visit(next, new Set([...path, node])));
    done.add(node);
    return found;
  };
  return Object.keys(graph).some((node) => visit(node, new Set()));
}

describe('feature dependencies (ADR-0015)', () => {
  const features = readdirSync(featuresDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  it('declares every feature', () => {
    expect(features.sort()).toEqual(Object.keys(ALLOWED).sort());
  });

  it.each(features)('%s uses only the features it may', (feature) => {
    expect([...dependencies(feature)].filter((used) => !ALLOWED[feature]?.includes(used))).toEqual([]);
  });

  it('has no dependency cycle', () => {
    expect(hasCycle(ALLOWED)).toBe(false);
    expect(hasCycle({ a: ['b'], b: ['a'] })).toBe(true);
  });
});
