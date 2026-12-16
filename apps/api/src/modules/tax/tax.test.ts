import { addDays, businessDate, isTaxPeriodStart } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, STAFF_PIN, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let admin: Signed;
let auditor: Signed;
let mark: string;

const today = () => businessDate(new Date());
const tomorrow = () => addDays(today(), 1);
/** The first day of a Gregorian or Ethiopian month after today. */
const nextPeriodStart = () => {
  let day = tomorrow();
  while (!isTaxPeriodStart(day)) day = addDays(day, 1);
  return day;
};
const approval = (username = 'second', reason = 'Advised by the tax adviser') => ({
  username,
  pin: STAFF_PIN,
  reason,
});

beforeEach(async () => {
  await resetBusinessData(owner);
  ({
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest()));
  app = createApp({ db });
  await addStaff(db, 'admin', { branchIds: [branchId], permissions: ['settings.manage'], pin: true });
  admin = await signIn(app, 'admin');
  await addStaff(db, 'second', { branchIds: [branchId], permissions: ['settings.manage'], pin: true });
  await addStaff(db, 'auditor', { branchIds: [branchId], permissions: ['reports.all'], pin: true });
  auditor = await signIn(app, 'auditor');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const recorded = () =>
  db
    .selectFrom('audit_event')
    .select(['action', 'entity_type', 'entity_id', 'data'])
    .where('seq', '>', mark)
    .orderBy('seq')
    .execute();

describe('GET /tax/configuration', () => {
  it('gives the regime from setup and the first rates, in force from before any document', async () => {
    const res = await as(app, auditor, 'get', '/tax/configuration');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      today: today(),
      regime: 'turnover_tax',
      rates: { vat: '15.00', turnoverTax: '2.00', withholding: { ratePercent: '3.00', threshold: '20000.00' } },
      regimeChanges: [{ regime: 'turnover_tax', effectiveFrom: '2000-01-01', status: 'in_force', approvedBy: null }],
    });
    expect(res.body.rateChanges).toHaveLength(3);
  });
});

describe('POST /tax/rates', () => {
  it('sets a rate from a later day with a second administrator’s approval, audited', async () => {
    const res = await as(app, admin, 'post', '/tax/rates').send({
      kind: 'vat',
      ratePercent: '16',
      effectiveFrom: tomorrow(),
      approval: approval(),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.rates.vat).toBe('15.00');
    expect(res.body.rateChanges[0]).toMatchObject({
      kind: 'vat',
      ratePercent: '16.00',
      effectiveFrom: tomorrow(),
      status: 'scheduled',
      reason: 'Advised by the tax adviser',
      createdBy: 'admin Bekele',
      approvedBy: 'second Bekele',
    });
    const events = await recorded();
    expect(events.map((e) => e.action)).toEqual(['approval.granted', 'tax.rate_scheduled']);
    expect(events[1]).toMatchObject({
      entity_type: 'tax_rate',
      entity_id: res.body.rateChanges[0].id,
      data: { kind: 'vat', ratePercent: '16', effectiveFrom: tomorrow(), reason: 'Advised by the tax adviser' },
    });

    const again = await as(app, admin, 'post', '/tax/rates').send({
      kind: 'vat',
      ratePercent: '17',
      effectiveFrom: tomorrow(),
      approval: approval(),
    });
    expect(again.body.error).toMatchObject({ code: 'TAX_CHANGE_EXISTS', details: { effectiveFrom: tomorrow() } });
  });

  it('refuses a change from today, one approved by the requester, and one asked without settings.manage', async () => {
    const body = { kind: 'withholding', ratePercent: '2', threshold: '10000', effectiveFrom: today() };
    const past = await as(app, admin, 'post', '/tax/rates').send({ ...body, approval: approval() });
    expect(past.status).toBe(422);
    expect(past.body.error).toMatchObject({
      code: 'TAX_CHANGE_DATE',
      details: { reason: 'past', earliest: tomorrow() },
    });
    const self = await as(app, admin, 'post', '/tax/rates').send({
      ...body,
      effectiveFrom: tomorrow(),
      approval: approval('admin'),
    });
    expect(self.body.error).toMatchObject({ code: 'APPROVAL_FAILED', details: { reason: 'same_user' } });
    const notAdmin = await as(app, admin, 'post', '/tax/rates').send({
      ...body,
      effectiveFrom: tomorrow(),
      approval: approval('auditor'),
    });
    expect(notAdmin.body.error).toMatchObject({ code: 'APPROVAL_FAILED', details: { reason: 'not_permitted' } });
    const forbidden = await as(app, auditor, 'post', '/tax/rates').send({ ...body, approval: approval() });
    expect(forbidden.body.error).toMatchObject({ code: 'FORBIDDEN', details: { permission: 'settings.manage' } });
    expect((await db.selectFrom('tax_rate').select('id').execute()).length).toBe(3);
  });

  it('applies the withholding rate in force on the payment date', async () => {
    await as(app, admin, 'post', '/tax/rates').send({
      kind: 'withholding',
      ratePercent: '2',
      threshold: '10000',
      effectiveFrom: tomorrow(),
      approval: approval(),
    });
    await addStaff(db, 'finance', { branchIds: [branchId], permissions: ['finance.manage'] });
    const finance = await signIn(app, 'finance');
    const now = await as(app, finance, 'get', '/payables');
    expect(now.body.withholding).toMatchObject({ ratePercent: '3.00', threshold: '20000.00' });
    const later = await as(app, finance, 'get', '/payables').query({ asOf: tomorrow() });
    expect(later.body.withholding).toMatchObject({ ratePercent: '2.00', threshold: '10000.00' });
  });
});

describe('POST /tax/regimes', () => {
  it('starts a regime on the first day of a Gregorian or Ethiopian month, never mid-month', async () => {
    const start = nextPeriodStart();
    let notStart = tomorrow();
    while (isTaxPeriodStart(notStart)) notStart = addDays(notStart, 1);
    const mid = await as(app, admin, 'post', '/tax/regimes').send({
      regime: 'vat',
      effectiveFrom: notStart,
      approval: approval(),
    });
    expect(mid.body.error).toMatchObject({ code: 'TAX_CHANGE_DATE', details: { reason: 'period', earliest: start } });

    const res = await as(app, admin, 'post', '/tax/regimes').send({
      regime: 'vat',
      effectiveFrom: start,
      approval: approval(),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.regime).toBe('turnover_tax');
    expect(res.body.regimeChanges[0]).toMatchObject({ regime: 'vat', effectiveFrom: start, status: 'scheduled' });
    expect((await recorded()).at(-1)).toMatchObject({ action: 'tax.regime_scheduled', entity_type: 'tax_regime' });
  });

  it('withdraws a change before it starts, with an approval, and never one in force', async () => {
    const res = await as(app, admin, 'post', '/tax/regimes').send({
      regime: 'presumptive',
      effectiveFrom: nextPeriodStart(),
      approval: approval(),
    });
    const [scheduled, first] = res.body.regimeChanges as { id: string }[];
    const started = await as(app, admin, 'post', `/tax/regimes/${first!.id}/withdraw`).send({ approval: approval() });
    expect(started.body.error).toMatchObject({ code: 'TAX_CHANGE_STARTED', details: { effectiveFrom: '2000-01-01' } });
    const withdrawn = await as(app, admin, 'post', `/tax/regimes/${scheduled!.id}/withdraw`).send({
      approval: approval('second', 'Not registering after all'),
    });
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.regimeChanges).toHaveLength(1);
    expect((await recorded()).at(-1)).toMatchObject({
      action: 'tax.change_withdrawn',
      entity_id: scheduled!.id,
      data: { type: 'tax_regime', reason: 'Not registering after all' },
    });
    const unknown = await as(app, admin, 'post', `/tax/rates/${scheduled!.id}/withdraw`).send({ approval: approval() });
    expect(unknown.status).toBe(404);
  });
});

describe('tax tables', () => {
  it('are never edited, and keep every rule already in force', async () => {
    const [rate] = await owner.db.selectFrom('tax_rate').select('id').execute();
    const edit = owner.db.updateTable('tax_rate').set({ rate_percent: '20' }).where('id', '=', rate!.id);
    expect(await pgErrorCode(edit.execute())).toBe('23001');
    expect(await pgErrorCode(db.updateTable('tax_regime').set({ reason: 'x' }).execute())).toBe('42501');
    expect(await pgErrorCode(owner.db.deleteFrom('tax_rate').where('id', '=', rate!.id).execute())).toBe('23001');
    expect(await pgErrorCode(owner.db.deleteFrom('tax_regime').execute())).toBe('23001');
    const zeroWithholding = owner.db
      .insertInto('tax_rate')
      .values({ kind: 'withholding', effective_from: tomorrow(), rate_percent: '2', reason: 'No threshold' });
    expect(await pgErrorCode(zeroWithholding.execute())).toBe('23514');
  });
});
