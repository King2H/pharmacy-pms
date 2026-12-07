import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint({ cwd: resolve(import.meta.dirname, '../../../..') });

async function ruleIds(code: string, file: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: resolve(import.meta.dirname, '..', file) });
  return (result?.messages ?? []).map((m) => m.ruleId ?? '');
}

const runsSql = "import { sql } from 'kysely';\nexport const q = sql`SELECT 1`;\n";

describe('SQL only in repositories (ADR-0001)', () => {
  it('refuses SQL in services, controllers, routes and policies', async () => {
    for (const file of [
      'modules/x/x.service.ts',
      'modules/x/x.controller.ts',
      'modules/x/x.routes.ts',
      'modules/x/x.policy.ts',
      'app.ts',
    ]) {
      expect(await ruleIds(runsSql, file)).toContain('@typescript-eslint/no-restricted-imports');
    }
    expect(await ruleIds("import pg from 'pg';\nexport const p = pg;\n", 'modules/x/x.service.ts')).toContain(
      '@typescript-eslint/no-restricted-imports',
    );
  });

  it('allows SQL in repositories and the database layer, and type imports anywhere', async () => {
    expect(await ruleIds(runsSql, 'modules/x/x.repository.ts')).toEqual([]);
    expect(await ruleIds(runsSql, 'db/something.ts')).toEqual([]);
    expect(
      await ruleIds(
        "import type { Kysely } from 'kysely';\nexport type K = Kysely<unknown>;\n",
        'modules/x/x.service.ts',
      ),
    ).toEqual([]);
  });
});
