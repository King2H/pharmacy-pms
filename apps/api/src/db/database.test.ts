import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { resolveTestDatabaseUrls } from '../tests/testDatabase.js';
import { createDatabase } from './database.js';
import { assertLeastPrivilege } from './privileges.js';
import { withTransaction } from './tx.js';

const urls = resolveTestDatabaseUrls(process.env);
const app = createDatabase(urls.appUrl, { max: 4 });
const owner = createDatabase(urls.ownerUrl, { max: 1 });
afterAll(async () => {
  await app.close();
  await owner.close();
});

// The scratch table from globalSetup is not part of the generated schema types.
const probe = () => sql.table('test_probe');
async function labels(): Promise<string[]> {
  const { rows } = await sql<{ label: string }>`SELECT label FROM ${probe()} ORDER BY id`.execute(app.db);
  return rows.map((r) => r.label);
}

describe('the API database user', () => {
  it('passes the least-privilege check', async () => {
    await expect(assertLeastPrivilege(app.db)).resolves.toBeUndefined();
  });

  it('cannot change the schema', async () => {
    await expect(sql`CREATE TABLE intruder (id int)`.execute(app.db)).rejects.toMatchObject({ code: '42501' });
    await expect(sql`DROP TABLE test_probe`.execute(app.db)).rejects.toMatchObject({ code: '42501' });
  });

  it('cannot read the migration history', async () => {
    await expect(sql`SELECT * FROM pgmigrations`.execute(app.db)).rejects.toMatchObject({ code: '42501' });
  });
});

describe('the startup privilege check', () => {
  it('refuses the database owner', async () => {
    await expect(assertLeastPrivilege(owner.db)).rejects.toThrow(
      /least-privilege user.*is a superuser|owns the database/,
    );
  });
});

describe('withTransaction', () => {
  it('commits when the work succeeds', async () => {
    const id = await withTransaction(app.db, async (tx) => {
      const { rows } = await sql<{
        id: number;
      }>`INSERT INTO ${probe()} (label) VALUES ('committed') RETURNING id`.execute(tx);
      return rows[0]?.id;
    });
    expect(id).toEqual(expect.any(Number));
    expect(await labels()).toContain('committed');
  });

  it('rolls back everything and rethrows when the work fails', async () => {
    await expect(
      withTransaction(app.db, async (tx) => {
        await sql`INSERT INTO ${probe()} (label) VALUES ('rolled back')`.execute(tx);
        throw new Error('business rule broken');
      }),
    ).rejects.toThrow('business rule broken');
    expect(await labels()).not.toContain('rolled back');
  });

  it('runs at the requested isolation level', async () => {
    const level = await withTransaction(
      app.db,
      async (tx) =>
        (await sql<{ level: string }>`SELECT current_setting('transaction_isolation') AS level`.execute(tx)).rows[0]
          ?.level,
      { isolationLevel: 'serializable' },
    );
    expect(level).toBe('serializable');
  });
});

describe('value types from the database', () => {
  it('returns dates as YYYY-MM-DD strings and money as exact decimal strings', async () => {
    await sql`INSERT INTO ${probe()} (label, amount, on_date) VALUES ('types', 1234.50, '2027-03-31')`.execute(app.db);
    const { rows } = await sql<{ amount: unknown; on_date: unknown }>`
      SELECT amount, on_date FROM ${probe()} WHERE label = 'types'`.execute(app.db);
    expect(rows[0]).toEqual({ amount: '1234.50', on_date: '2027-03-31' });
  });

  it('works in UTC', async () => {
    const { rows } = await sql<{ tz: string }>`SELECT current_setting('TimeZone') AS tz`.execute(app.db);
    expect(rows[0]?.tz).toBe('UTC');
  });
});
