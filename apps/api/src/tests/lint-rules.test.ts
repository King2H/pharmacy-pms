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

describe('modules meet only through their public interface (ADR-0015)', () => {
  const rule = 'boundaries/public-interface';

  it('refuses a deep import into another module, from a module or from outside the modules', async () => {
    const deep = "import { x } from '../y/y.repository.js';\nexport const z = x;\n";
    expect(await ruleIds(deep, 'modules/x/x.service.ts')).toContain(rule);
    expect(await ruleIds("import { x } from './modules/y/y.service.js';\nexport const z = x;\n", 'app.ts')).toContain(
      rule,
    );
  });

  it("allows another module's index and any file of the module itself", async () => {
    expect(
      await ruleIds("import { x } from '../y/index.js';\nexport const z = x;\n", 'modules/x/x.service.ts'),
    ).toEqual([]);
    expect(
      await ruleIds("import { x } from './x.repository.js';\nexport const z = x;\n", 'modules/x/x.service.ts'),
    ).toEqual([]);
  });
});
