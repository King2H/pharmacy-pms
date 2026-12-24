import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Which modules each module may use (ADR-0015). Dependencies point one way, from the modules that build
 * on others to the ones they build on; a new dependency is a design decision, recorded here.
 */
const ALLOWED: Record<string, readonly string[]> = {
  audit: [],
  attachments: [],
  numbering: [],
  system: ['backup'],
  organization: ['audit'],
  settings: ['audit', 'organization'],
  access: ['audit'],
  alerts: ['audit'],
  auth: ['access', 'audit', 'settings'],
  users: ['access', 'audit', 'auth', 'organization'],
  approvals: ['access', 'audit', 'auth'],
  catalogue: ['audit', 'organization'],
  pricing: ['audit', 'catalogue', 'inventory', 'organization', 'settings'],
  inventory: ['alerts', 'approvals', 'audit', 'catalogue', 'numbering', 'organization', 'settings'],
  suppliers: ['audit'],
  customers: ['audit'],
  patients: ['audit', 'catalogue', 'organization'],
  prescribers: ['audit'],
  prescriptions: ['attachments', 'audit', 'numbering', 'organization', 'patients', 'prescribers', 'settings'],
  finance: ['approvals', 'audit'],
  shifts: ['audit', 'numbering', 'organization', 'settings'],
  sales: [
    'approvals',
    'audit',
    'catalogue',
    'customers',
    'finance',
    'inventory',
    'numbering',
    'organization',
    'patients',
    'prescriptions',
    'pricing',
    'receivables',
    'settings',
    'shifts',
    'tax',
  ],
  receivables: ['approvals', 'audit', 'customers', 'finance', 'numbering', 'organization', 'settings', 'shifts'],
  expenses: ['approvals', 'attachments', 'audit', 'finance', 'numbering', 'organization', 'shifts'],
  payables: ['approvals', 'audit', 'finance', 'numbering', 'organization', 'settings', 'suppliers', 'tax'],
  tax: ['approvals', 'audit', 'organization'],
  pnl: [],
  backup: ['audit', 'inventory'],
  reports: ['settings'],
  dashboard: ['inventory', 'organization', 'payables', 'pricing', 'reports', 'sales', 'shifts'],
  purchasing: [
    'audit',
    'catalogue',
    'inventory',
    'numbering',
    'organization',
    'payables',
    'pricing',
    'settings',
    'suppliers',
  ],
};

const modulesDir = resolve(import.meta.dirname, '../modules');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** The other modules a module's production code imports. */
function dependencies(module: string): Set<string> {
  const used = new Set<string>();
  for (const file of sourceFiles(join(modulesDir, module))) {
    for (const [, path] of readFileSync(file, 'utf8').matchAll(/from '(\.[^']+)'/g)) {
      const target = /\/modules\/([^/]+)\//.exec(resolve(join(file, '..'), path!));
      if (target && target[1] !== module) used.add(target[1]!);
    }
  }
  return used;
}

function cycle(graph: Record<string, readonly string[]>): string[] | null {
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (node: string, path: string[]): string[] | null => {
    if (state.get(node) === 'done') return null;
    if (state.get(node) === 'visiting') return [...path.slice(path.indexOf(node)), node];
    state.set(node, 'visiting');
    for (const next of graph[node] ?? []) {
      const found = visit(next, [...path, node]);
      if (found) return found;
    }
    state.set(node, 'done');
    return null;
  };
  for (const node of Object.keys(graph)) {
    const found = visit(node, []);
    if (found) return found;
  }
  return null;
}

describe('module dependencies (ADR-0015)', () => {
  const modules = readdirSync(modulesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  it('declares every module', () => {
    expect(modules.sort()).toEqual(Object.keys(ALLOWED).sort());
  });

  it.each(modules)('%s uses only the modules it may', (module) => {
    const extra = [...dependencies(module)].filter((used) => !ALLOWED[module]?.includes(used));
    expect(extra).toEqual([]);
  });

  it('has no dependency cycle', () => {
    expect(cycle(ALLOWED)).toBeNull();
    expect(cycle({ a: ['b'], b: ['c'], c: ['a'] })).toEqual(['a', 'b', 'c', 'a']);
  });
});
