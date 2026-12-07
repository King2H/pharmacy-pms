import { sql } from 'kysely';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { setupInstallation } from '../organization/organization.service.js';
import { nextDocumentNumber } from './numbering.service.js';

const PARALLEL = 20;
const { app: database, owner } = openTestDatabases({ max: PARALLEL + 2 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let branch: { id: string; code: string };
beforeEach(async () => {
  await resetBusinessData(owner);
  ({ branch } = await setupInstallation(db, setupRequest()));
});

const take = (docType: 'SAL' | 'GRN' = 'SAL', businessDate = '2026-12-07', on = branch) =>
  withTransaction(db, (tx) => nextDocumentNumber(tx, { branch: on, docType, businessDate }));

describe('nextDocumentNumber', () => {
  it('numbers each branch, type and year from 1', async () => {
    expect(await take()).toEqual({ number: 'B01-SAL-2026-000001', year: 2026, sequence: 1 });
    expect((await take()).number).toBe('B01-SAL-2026-000002');
    expect((await take('GRN')).number).toBe('B01-GRN-2026-000001');
    expect((await take('SAL', '2027-01-01')).number).toBe('B01-SAL-2027-000001');

    const b02 = await db
      .insertInto('branch')
      .values({ code: 'B02', name_en: 'Second', name_am: 'ሁለተኛ' })
      .returning(['id', 'code'])
      .executeTakeFirstOrThrow();
    expect((await take('SAL', '2026-12-07', b02)).number).toBe('B02-SAL-2026-000001');
    expect((await take()).number).toBe('B01-SAL-2026-000003');
  });

  it('gives the number back when the posting transaction rolls back', async () => {
    await take();
    await expect(
      withTransaction(db, async (tx) => {
        await nextDocumentNumber(tx, { branch, docType: 'SAL', businessDate: '2026-12-07' });
        throw new Error('posting failed');
      }),
    ).rejects.toThrow('posting failed');
    expect((await take()).number).toBe('B01-SAL-2026-000002');
  });

  it(`hands out 1..${PARALLEL} to ${PARALLEL} simultaneous postings: no gaps, no duplicates`, async () => {
    const sequences = await Promise.all(
      Array.from({ length: PARALLEL }, () =>
        withTransaction(db, async (tx) => {
          const { sequence } = await nextDocumentNumber(tx, { branch, docType: 'SAL', businessDate: '2026-12-07' });
          await sleep(5); // hold the counter while the rest of the document would be written
          return sequence;
        }),
      ),
    );
    expect([...sequences].sort((a, b) => a - b)).toEqual(Array.from({ length: PARALLEL }, (_, i) => i + 1));
  });

  it('keeps committed numbers gapless when some simultaneous postings roll back', async () => {
    const outcomes = await Promise.allSettled(
      Array.from({ length: PARALLEL }, (_, i) =>
        withTransaction(db, async (tx) => {
          const { sequence } = await nextDocumentNumber(tx, { branch, docType: 'SAL', businessDate: '2026-12-07' });
          await sleep(2);
          if (i % 2 === 1) throw new Error('posting failed');
          return sequence;
        }),
      ),
    );
    const committed = outcomes.flatMap((o) => (o.status === 'fulfilled' ? [o.value] : []));
    expect(committed.sort((a, b) => a - b)).toEqual(Array.from({ length: PARALLEL / 2 }, (_, i) => i + 1));
    expect((await take()).sequence).toBe(PARALLEL / 2 + 1);
  });
});

describe('document_sequence', () => {
  it('only moves forward one number at a time', async () => {
    await take();
    const series = sql`UPDATE document_sequence SET next_value = next_value`;
    expect(await pgErrorCode(sql`${series} + 5`.execute(db))).toBe('23514');
    expect(await pgErrorCode(sql`${series} - 1`.execute(db))).toBe('23514');
    expect(await pgErrorCode(sql`UPDATE document_sequence SET year = 2030`.execute(db))).toBe('23514');
    expect((await take()).sequence).toBe(2);
  });
});
