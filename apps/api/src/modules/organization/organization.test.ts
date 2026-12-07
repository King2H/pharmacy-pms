import { sql } from 'kysely';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { AppError } from '../../lib/errors.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { getSetupStatus, setupInstallation } from './organization.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});
beforeEach(() => resetBusinessData(owner));

const count = async (table: 'organization' | 'branch' | 'location') =>
  Number(
    (
      await db
        .selectFrom(table)
        .select((eb) => eb.fn.countAll().as('n'))
        .executeTakeFirstOrThrow()
    ).n,
  );

describe('setupInstallation', () => {
  it('creates the organization, the first branch and its default locations', async () => {
    const result = await setupInstallation(db, setupRequest());

    expect(result.branch).toMatchObject({ code: 'B01', timeZone: 'Africa/Addis_Ababa' });
    expect(result.locations.map((l) => [l.kind, l.isDefault]).sort()).toEqual([
      ['quarantine', true],
      ['sellable', true],
      ['store', true],
    ]);
    const org = await db.selectFrom('organization').selectAll().executeTakeFirstOrThrow();
    expect(org).toMatchObject({ id: result.organizationId, name_en: 'Test Pharmacy', vat_registered: false });
    expect(org.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/); // UUIDv7
    expect(await getSetupStatus(db)).toEqual({ configured: true });
  });

  it('runs once: a second setup is refused and changes nothing', async () => {
    await setupInstallation(db, setupRequest());
    const second = setupInstallation(db, setupRequest({ branchCode: 'B02' }));
    await expect(second).rejects.toBeInstanceOf(AppError);
    await expect(second).rejects.toMatchObject({ code: 'ALREADY_SET_UP', status: 409 });
    expect(await count('branch')).toBe(1);
  });

  it('lets exactly one of two simultaneous setups through', async () => {
    const results = await Promise.allSettled([
      setupInstallation(db, setupRequest({ branchCode: 'B01' })),
      setupInstallation(db, setupRequest({ branchCode: 'B02' })),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected').map((r) => (r.reason as AppError).code)).toEqual([
      'ALREADY_SET_UP',
    ]);
    expect([await count('organization'), await count('branch'), await count('location')]).toEqual([1, 1, 3]);
  });

  it('is all or nothing: a branch the database refuses leaves no organization behind', async () => {
    // Past the contract's check on purpose, to reach the database constraint.
    const input = setupRequest();
    input.branch.code = 'b-1';
    await expect(setupInstallation(db, input)).rejects.toMatchObject({
      code: '23514',
    });
    expect(await getSetupStatus(db)).toEqual({ configured: false });
  });
});

describe('GET /api/v1/setup/status', () => {
  it('answers whether the installation is set up', async () => {
    const app = createApp({ db });
    expect((await request(app).get('/api/v1/setup/status')).body).toEqual({ configured: false });
    await setupInstallation(db, setupRequest());
    expect((await request(app).get('/api/v1/setup/status')).body).toEqual({ configured: true });
  });
});

describe('organization tables', () => {
  it('hold one organization, which needs a TIN to be VAT-registered', async () => {
    const { organizationId } = await setupInstallation(db, setupRequest());
    const another = sql`INSERT INTO organization (name_en, name_am, licence_type) VALUES ('X', 'X', 'pharmacy')`;
    expect(await pgErrorCode(another.execute(db))).toBe('23505');
    const vat = db.updateTable('organization').set({ vat_registered: true }).where('id', '=', organizationId);
    expect(await pgErrorCode(vat.execute())).toBe('23514');
  });

  it('allow one default location of each kind per branch, and unique branch codes', async () => {
    const { branch } = await setupInstallation(db, setupRequest());
    const secondDefault = db
      .insertInto('location')
      .values({ branch_id: branch.id, name_en: 'Shelf 2', name_am: 'መደርደሪያ 2', kind: 'sellable', is_default: true });
    expect(await pgErrorCode(secondDefault.execute())).toBe('23505');
    await db
      .insertInto('location')
      .values({ branch_id: branch.id, name_en: 'Shelf 2', name_am: 'መደርደሪያ 2', kind: 'sellable' })
      .execute();
    const sameCode = db.insertInto('branch').values({ code: 'B01', name_en: 'Other', name_am: 'ሌላ' });
    expect(await pgErrorCode(sameCode.execute())).toBe('23505');
  });

  it("cannot be deleted by the API's user: they are deactivated instead", async () => {
    await setupInstallation(db, setupRequest());
    for (const table of ['organization', 'branch', 'location', 'document_sequence'] as const) {
      expect({ table, code: await pgErrorCode(db.deleteFrom(table).execute()) }).toEqual({ table, code: '42501' });
    }
  });
});
