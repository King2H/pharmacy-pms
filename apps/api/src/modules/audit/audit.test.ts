import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, pgErrorCode } from '../../tests/fixtures.js';
import { resolveTestDatabaseUrls } from '../../tests/testDatabase.js';
import { recordAuditEvent, SYSTEM_ACTOR, verifyAuditChain } from './audit.service.js';

const { app: database, owner } = openTestDatabases({ max: 6 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

const write = (label: string) =>
  withTransaction(db, (tx) =>
    recordAuditEvent(tx, { actor: SYSTEM_ACTOR, action: 'setting.changed', entityId: label, data: { label } }),
  );

beforeAll(async () => {
  for (const label of ['first', 'second', 'third']) await write(label);
});

/** As the owner, in a transaction that is rolled back: disables the guard triggers and runs `tamper`. */
async function verifyAfterTampering(tamper: string) {
  return owner.db
    .transaction()
    .execute(async (tx) => {
      await sql`ALTER TABLE audit_event DISABLE TRIGGER USER`.execute(tx);
      await sql.raw(tamper).execute(tx);
      throw { report: await verifyAuditChain(tx) };
    })
    .catch((rolledBack: { report: Awaited<ReturnType<typeof verifyAuditChain>> }) => rolledBack.report);
}

const lastSeq = async () => (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq;

describe('audit_event is append-only', () => {
  it("refuses UPDATE, DELETE and TRUNCATE to the API's role", async () => {
    expect(await pgErrorCode(db.updateTable('audit_event').set({ action: 'x.y' }).execute())).toBe('42501');
    expect(await pgErrorCode(db.deleteFrom('audit_event').execute())).toBe('42501');
    expect(await pgErrorCode(sql`TRUNCATE audit_event`.execute(db))).toBe('42501');
  });

  it('refuses them to the owner too, through triggers', async () => {
    expect(await pgErrorCode(owner.db.updateTable('audit_event').set({ action: 'x.y' }).execute())).toBe('42501');
    expect(await pgErrorCode(owner.db.deleteFrom('audit_event').execute())).toBe('42501');
    expect(await pgErrorCode(sql`TRUNCATE audit_event`.execute(owner.db))).toBe('42501');
    expect(await pgErrorCode(owner.db.deleteFrom('audit_head').execute())).toBe('42501');
  });

  it("keeps the head and the numbering out of the API role's reach", async () => {
    expect(await pgErrorCode(db.updateTable('audit_head').set({ seq: '1' }).execute())).toBe('42501');
    expect(await pgErrorCode(sql`SELECT nextval('audit_event_seq_seq')`.execute(db))).toBe('42501');
  });

  it('refuses an event that does not follow the head', async () => {
    const forged = db
      .insertInto('audit_event')
      .values({
        occurred_at: new Date(),
        action: 'auth.login',
        prev_hash: Buffer.alloc(32, 7),
        hash: Buffer.alloc(32, 8),
      })
      .execute();
    expect(await pgErrorCode(forged)).toBe('P0001');
  });
});

describe('verifyAuditChain', () => {
  it('finds an intact chain', async () => {
    const report = await verifyAuditChain(db, { batchSize: 2 });
    expect(report).toMatchObject({ ok: true, lastSeq: await lastSeq() });
    expect(report.checked).toBeGreaterThanOrEqual(3);
  });

  it('finds a changed event', async () => {
    const seq = await lastSeq();
    const report = await verifyAfterTampering(`UPDATE audit_event SET data = '{"label":"forged"}' WHERE seq = ${seq}`);
    expect(report).toMatchObject({ ok: false, problem: { seq, problem: 'hash_mismatch' } });
  });

  it('finds a removed event', async () => {
    const seq = await lastSeq();
    const report = await verifyAfterTampering(
      `DELETE FROM audit_event WHERE seq = (SELECT max(seq) FROM audit_event WHERE seq < ${seq})`,
    );
    expect(report).toMatchObject({ ok: false, problem: { seq, problem: 'broken_link' } });
  });

  it('finds events cut off the end', async () => {
    const report = await verifyAfterTampering(`DELETE FROM audit_event WHERE seq = (SELECT max(seq) FROM audit_event)`);
    expect(report).toMatchObject({ ok: false, problem: { problem: 'head_mismatch' } });
  });
});

describe('writing events', () => {
  it('keeps a valid chain under concurrent writers, in seq order', async () => {
    const before = await lastSeq();
    const seqs = await Promise.all(Array.from({ length: 30 }, (_, i) => write(`concurrent ${i}`)));
    expect(new Set(seqs).size).toBe(30);
    expect(await verifyAuditChain(db)).toMatchObject({ ok: true });
    const written = await db
      .selectFrom('audit_event')
      .select('seq')
      .where('seq', '>', before as string)
      .orderBy('seq')
      .execute();
    expect(written).toHaveLength(30);
  });

  it('commits with the change it records, or not at all', async () => {
    const before = await lastSeq();
    await expect(
      withTransaction(db, async (tx) => {
        await recordAuditEvent(tx, { actor: SYSTEM_ACTOR, action: 'setting.changed', data: { label: 'rolled back' } });
        throw new Error('the change failed');
      }),
    ).rejects.toThrow('the change failed');
    expect(await lastSeq()).toBe(before);
    expect(await verifyAuditChain(db)).toMatchObject({ ok: true });
  });

  it('turns a concurrent write into a serialization failure under REPEATABLE READ, never a fork', async () => {
    const failure = withTransaction(
      db,
      async (tx) => {
        await sql`SELECT 1`.execute(tx); // the snapshot is taken here
        await write('meanwhile');
        await recordAuditEvent(tx, { actor: SYSTEM_ACTOR, action: 'setting.changed', data: { label: 'stale' } });
      },
      { isolationLevel: 'repeatable read' },
    );
    expect(await pgErrorCode(failure)).toBe('40001');
    expect(await verifyAuditChain(db)).toMatchObject({ ok: true });
  });
});

describe('npm run audit:verify', () => {
  const run = (url: string) =>
    promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', resolve(import.meta.dirname, '../../../scripts/audit-verify.ts')],
      { env: { ...process.env, DATABASE_URL: url } },
    ).then(
      ({ stdout }) => ({ code: 0, output: stdout }),
      (error: { code: number; stderr: string }) => ({ code: error.code, output: error.stderr }),
    );

  it('reports an intact chain, and a changed event with exit code 1', async () => {
    const { appUrl } = resolveTestDatabaseUrls(process.env);
    const intact = await run(appUrl);
    expect(intact).toMatchObject({ code: 0, output: expect.stringMatching(/^Audit chain intact: \d+ events/) });

    const seq = (await lastSeq()) as string;
    const original = await owner.db
      .selectFrom('audit_event')
      .select('data')
      .where('seq', '=', seq)
      .executeTakeFirstOrThrow();
    await sql`ALTER TABLE audit_event DISABLE TRIGGER audit_event_append_only`.execute(owner.db);
    try {
      await sql`UPDATE audit_event SET data = '{"label":"forged"}' WHERE seq = ${seq}`.execute(owner.db);
      const broken = await run(appUrl);
      expect(broken.code).toBe(1);
      expect(broken.output).toContain(`BROKEN at event #${seq}: its content no longer matches its hash`);
    } finally {
      await sql`UPDATE audit_event SET data = ${JSON.stringify(original.data)}::jsonb WHERE seq = ${seq}`.execute(
        owner.db,
      );
      await sql`ALTER TABLE audit_event ENABLE TRIGGER audit_event_append_only`.execute(owner.db);
    }
    expect(await verifyAuditChain(db)).toMatchObject({ ok: true });
  });
});
