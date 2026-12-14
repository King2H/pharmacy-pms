import { addDays, businessDate, type Prescription } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { SYSTEM_ACTOR } from '../audit/index.js';
import { setupInstallation } from '../organization/organization.service.js';
import { writeSetting } from '../settings/settings.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let technician: Signed;
let auditor: Signed;
let mark: string;
let ids: {
  patient: string;
  prescriber: string;
  facility: string;
  amoxicillin: string;
  panadol: string;
  morphine: string;
  oral: string;
};
const today = businessDate(new Date(), 'Africa/Addis_Ababa');

/** The smallest files each check accepts as what they say they are. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PDF = Buffer.from('%PDF-1.4\n%\n');

beforeEach(async () => {
  await resetBusinessData(owner);
  const {
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest());
  app = createApp({ db });
  await addStaff(db, 'tech', { branchIds: [branchId], roles: ['technician'], qualification: 'druggist' });
  technician = await signIn(app, 'tech');
  await addStaff(db, 'auditor', { branchIds: [branchId], roles: ['auditor'] });
  auditor = await signIn(app, 'auditor');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;

  const created = async (path: string, body: object) => {
    const res = await as(app, technician, 'post', path).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return (res.body as { id: string }).id;
  };
  const facility = await created('/facilities', { name: 'Tikur Anbessa Hospital', kind: 'hospital', town: 'Addis' });
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const product = async (code: string, name: string, productClass: 'rx' | 'controlled') =>
    (
      await db
        .insertInto('product')
        .values({
          internal_code: code,
          brand_name: name,
          category_id: categoryId,
          product_class: productClass,
          controlled_schedule: productClass === 'controlled' ? 'narcotic' : null,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
  ids = {
    facility,
    patient: await created('/patients', { fullName: 'Almaz Kebede', sex: 'female', ageYears: 34 }),
    prescriber: await created('/prescribers', {
      fullName: 'Dr Dawit Haile',
      profession: 'physician',
      licenceNumber: 'MD-1234',
      facilityId: facility,
    }),
    amoxicillin: (
      await db.insertInto('generic').values({ inn_name: 'Amoxicillin' }).returning('id').executeTakeFirstOrThrow()
    ).id,
    panadol: await product('PAN500', 'Panadol 500 mg', 'rx'),
    morphine: await product('MOR10', 'Morphine 10 mg', 'controlled'),
    oral: (
      await db.selectFrom('administration_route').select('id').where('code', '=', 'oral').executeTakeFirstOrThrow()
    ).id,
  };
});

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['entity_id', 'data'])
    .where('seq', '>', mark)
    .where('action', '=', action)
    .orderBy('seq')
    .execute();

const entry = (overrides: object = {}) => ({
  patientId: ids.patient,
  prescriberId: ids.prescriber,
  facilityId: ids.facility,
  issueDate: today,
  kind: 'normal',
  items: [
    {
      genericId: ids.amoxicillin,
      dose: '500 mg',
      frequency: 'Three times a day',
      duration: '7 days',
      routeId: ids.oral,
      quantity: 21,
    },
    { productId: ids.panadol, quantity: 20, refills: 1, instructions: 'After food' },
  ],
  ...overrides,
});

const enter = async (overrides: object = {}): Promise<Prescription> => {
  const res = await as(app, technician, 'post', '/prescriptions').send(entry(overrides));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Prescription;
};

describe('entering a prescription', () => {
  it('numbers it at the branch, fixes its validity and lists what may be given of each item', async () => {
    const rx = await enter();
    expect(rx).toMatchObject({
      number: `B01-RX-${today.slice(0, 4)}-000001`,
      branch: { code: 'B01' },
      patient: { id: ids.patient, fullName: 'Almaz Kebede' },
      prescriber: { id: ids.prescriber, licenceNumber: 'MD-1234' },
      facility: { id: ids.facility, name: 'Tikur Anbessa Hospital' },
      issueDate: today,
      kind: 'normal',
      serialNumber: null,
      validUntil: addDays(today, 30),
      state: 'open',
      cancellation: null,
      attachments: [],
      createdBy: expect.any(String),
    });
    expect(rx.items).toEqual([
      expect.objectContaining({
        lineNo: 1,
        generic: { id: ids.amoxicillin, innName: 'Amoxicillin' },
        product: null,
        dose: '500 mg',
        route: { id: ids.oral, code: 'oral', nameEn: 'Oral', nameAm: 'በአፍ' },
        quantity: 21,
        refills: 0,
        dispensedQuantity: 0,
        balance: 21,
      }),
      expect.objectContaining({
        lineNo: 2,
        product: expect.objectContaining({ id: ids.panadol, brandName: 'Panadol 500 mg' }),
        refills: 1,
        balance: 40,
        instructions: 'After food',
      }),
    ]);
    expect(await auditOf('prescription.created')).toEqual([
      { entity_id: rx.id, data: { number: rx.number, kind: 'normal', items: 2 } },
    ]);
    expect((await as(app, auditor, 'get', `/prescriptions/${rx.id}`)).body).toEqual(rx);
    expect((await enter()).number).toBe(`B01-RX-${today.slice(0, 4)}-000002`);
  });

  it('takes the validity period of its kind from the settings', async () => {
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'rx.validity_days', value: 10, branchId: null });
    expect((await enter()).validUntil).toBe(addDays(today, 10));
    const controlled = await enter({
      kind: 'controlled',
      serialNumber: 'cd-001',
      items: [{ productId: ids.morphine, quantity: 10 }],
    });
    expect(controlled).toMatchObject({ validUntil: addDays(today, 7), serialNumber: 'CD-001' });
  });

  it('refuses a future, an expired or an inconsistent entry', async () => {
    const send = (overrides: object) => as(app, technician, 'post', '/prescriptions').send(entry(overrides));
    const issues = async (overrides: object) => {
      const res = await send(overrides);
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      return (res.body.error.details.issues as { path: (string | number)[]; message: string }[]).map((issue) => [
        issue.path.join('.'),
        issue.message,
      ]);
    };
    expect(await issues({ issueDate: addDays(today, 1) })).toEqual([
      ['body.issueDate', 'The issue date is in the future'],
    ]);
    expect(await issues({ issueDate: addDays(today, -31) })).toEqual([
      ['body.issueDate', `This prescription expired on ${addDays(today, -1)}`],
    ]);
    expect(await issues({ kind: 'controlled' })).toEqual([
      ['body.serialNumber', 'A controlled prescription needs the serial number of its form'],
      ['body.items.1.refills', 'A controlled prescription allows no refills'],
    ]);
    expect(await issues({ serialNumber: 'CD-9' })).toEqual([
      ['body.serialNumber', 'Only a controlled prescription has one'],
    ]);
    expect(await issues({ items: [{ productId: ids.morphine, quantity: 10 }] })).toEqual([
      ['body.items.0.productId', 'A controlled medicine is prescribed only on a controlled prescription'],
    ]);
    expect(await issues({ items: [{ genericId: ids.amoxicillin, productId: ids.panadol, quantity: 1 }] })).toEqual([
      ['body.items.0.genericId', 'Choose a generic or a product'],
    ]);
    const unknown = crypto.randomUUID();
    expect(
      await issues({ patientId: unknown, items: [{ genericId: unknown, routeId: unknown, quantity: 1 }] }),
    ).toEqual([
      ['body.patientId', 'No such patient'],
      ['body.items.0.genericId', 'No such generic'],
      ['body.items.0.routeId', 'No such route'],
    ]);
    await db.updateTable('patient').set({ is_active: false }).execute();
    expect(await issues({})).toEqual([['body.patientId', 'This patient is inactive']]);
    expect(await db.selectFrom('prescription').select('id').execute()).toEqual([]);
  });

  it('uses a special form serial number once, until that entry is cancelled', async () => {
    const first = await enter({
      kind: 'controlled',
      serialNumber: 'CD-001',
      items: [{ productId: ids.morphine, quantity: 10 }],
    });
    const again = await as(app, technician, 'post', '/prescriptions').send(
      entry({ kind: 'controlled', serialNumber: ' cd-001 ', items: [{ productId: ids.morphine, quantity: 10 }] }),
    );
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({
      code: 'ALREADY_EXISTS',
      details: { field: 'serialNumber', number: first.number },
    });
    await as(app, technician, 'post', `/prescriptions/${first.id}/cancel`).send({ reason: 'Wrong patient' });
    expect(
      (await enter({ kind: 'controlled', serialNumber: 'CD-001', items: [{ productId: ids.morphine, quantity: 10 }] }))
        .serialNumber,
    ).toBe('CD-001');
  });
});

describe('the prescription register', () => {
  it('finds prescriptions by number, serial number, patient or prescriber, and by state', async () => {
    const first = await enter();
    const controlled = await enter({
      kind: 'controlled',
      serialNumber: 'CD-777',
      items: [{ productId: ids.morphine, quantity: 5 }],
    });
    const list = async (query: string) =>
      (
        (await as(app, auditor, 'get', `/prescriptions?${query}`)).body as { prescriptions: { number: string }[] }
      ).prescriptions.map((rx) => rx.number);
    expect(await list('')).toEqual([controlled.number, first.number]);
    expect(await list('search=almaz')).toEqual([controlled.number, first.number]);
    expect(await list('search=dawit%20md-1234')).toHaveLength(2);
    expect(await list('search=cd-777')).toEqual([controlled.number]);
    expect(await list(`search=${first.number}`)).toEqual([first.number]);
    expect(await list('kind=normal')).toEqual([first.number]);
    expect(await list('search=nobody')).toEqual([]);

    await db
      .updateTable('prescription_item')
      .set({ dispensed_quantity: 5 })
      .where('prescription_id', '=', first.id)
      .where('line_no', '=', 1)
      .execute();
    expect(await list('state=partly_dispensed')).toEqual([first.number]);
    await db
      .updateTable('prescription_item')
      .set({ dispensed_quantity: sql`quantity * (refills + 1)` })
      .where('prescription_id', '=', first.id)
      .execute();
    expect(await list('state=dispensed')).toEqual([first.number]);
    expect(await list('state=active')).toEqual([controlled.number]);
    await owner.db
      .updateTable('prescription')
      .set({ valid_until: addDays(today, -1), issue_date: addDays(today, -8) })
      .where('id', '=', controlled.id)
      .execute();
    expect(await list('state=expired')).toEqual([controlled.number]);
    expect((await as(app, auditor, 'get', '/prescriptions?state=expired')).body).toMatchObject({
      total: 1,
      prescriptions: [
        {
          patient: { id: ids.patient, code: expect.any(String), fullName: 'Almaz Kebede' },
          prescriber: { fullName: 'Dr Dawit Haile' },
          state: 'expired',
          itemCount: 1,
        },
      ],
    });
    expect((await as(app, technician, 'get', `/prescriptions/${crypto.randomUUID()}`)).status).toBe(404);
  });
});

describe('correcting and cancelling', () => {
  it('corrects the whole entry while nothing was dispensed, auditing which parts changed', async () => {
    const rx = await enter();
    const res = await as(app, technician, 'put', `/prescriptions/${rx.id}`).send(
      entry({ facilityId: null, items: [{ genericId: ids.amoxicillin, quantity: 30 }] }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ number: rx.number, facility: null, items: [{ quantity: 30, dose: null }] });
    expect(await auditOf('prescription.updated')).toEqual([
      { entity_id: rx.id, data: { number: rx.number, changed: ['facility', 'items'] } },
    ]);

    // A prescriber deactivated since stays on the prescription; a new one must be active.
    await db.updateTable('prescriber').set({ is_active: false }).execute();
    expect((await as(app, technician, 'put', `/prescriptions/${rx.id}`).send(entry())).status).toBe(200);

    await db
      .updateTable('prescription_item')
      .set({ dispensed_quantity: 1 })
      .where('prescription_id', '=', rx.id)
      .execute();
    const started = await as(app, technician, 'put', `/prescriptions/${rx.id}`).send(entry());
    expect(started.status).toBe(409);
    expect(started.body.error).toMatchObject({
      code: 'PRESCRIPTION_STATUS',
      details: { reason: 'dispensing_started' },
    });
  });

  it('cancels what is left with a reason, once, and not a dispensed prescription', async () => {
    const rx = await enter();
    const cancelled = await as(app, technician, 'post', `/prescriptions/${rx.id}/cancel`).send({
      reason: ' Patient left ',
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({
      state: 'cancelled',
      cancellation: { at: expect.any(String), by: expect.any(String), reason: 'Patient left' },
    });
    expect(await auditOf('prescription.cancelled')).toEqual([
      { entity_id: rx.id, data: { number: rx.number, reason: 'Patient left' } },
    ]);
    for (const [method, path, body] of [
      ['post', `/prescriptions/${rx.id}/cancel`, { reason: 'Again' }],
      ['put', `/prescriptions/${rx.id}`, entry()],
    ] as const) {
      const res = await as(app, technician, method, path).send(body);
      expect(res.body.error).toMatchObject({ code: 'PRESCRIPTION_STATUS', details: { reason: 'cancelled' } });
    }
    expect(
      await pgErrorCode(db.updateTable('prescription').set({ notes: 'x' }).where('id', '=', rx.id).execute()),
    ).toBe('23001');

    const given = await enter();
    await db
      .updateTable('prescription_item')
      .set({ dispensed_quantity: sql`quantity * (refills + 1)` })
      .where('prescription_id', '=', given.id)
      .execute();
    const res = await as(app, technician, 'post', `/prescriptions/${given.id}/cancel`).send({ reason: 'Done' });
    expect(res.body.error).toMatchObject({ code: 'PRESCRIPTION_STATUS', details: { reason: 'dispensed' } });
  });

  it('never deletes a prescription and never gives more than it allows', async () => {
    const rx = await enter();
    expect(await pgErrorCode(db.deleteFrom('prescription').execute())).toBe('42501');
    expect(
      await pgErrorCode(
        db
          .updateTable('prescription_item')
          .set({ dispensed_quantity: 22 })
          .where('prescription_id', '=', rx.id)
          .where('line_no', '=', 1)
          .execute(),
      ),
    ).toBe('23514');
  });
});

describe('attachments', () => {
  const upload = (rxId: string, file: Buffer, type: string, name = 'rx.jpg') =>
    as(app, technician, 'post', `/prescriptions/${rxId}/attachments?fileName=${encodeURIComponent(name)}`)
      .set('Content-Type', type)
      .send(file);

  it('keeps a photo of the paper prescription, once, and serves it back uncached', async () => {
    const rx = await enter();
    const res = await upload(rx.id, JPEG, 'image/jpeg', 'ማዘዣ photo.jpg');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      fileName: 'ማዘዣ photo.jpg',
      mediaType: 'image/jpeg',
      byteSize: JPEG.length,
      createdAt: expect.any(String),
    });
    const again = await upload(rx.id, JPEG, 'image/jpeg', 'other name.jpg');
    expect(again.status).toBe(200);
    expect(again.body).toEqual(res.body);
    expect((await upload(rx.id, PDF, 'application/pdf', 'scan.pdf')).status).toBe(201);
    expect((await as(app, auditor, 'get', `/prescriptions/${rx.id}`)).body.attachments).toHaveLength(2);
    expect(await auditOf('prescription.attachment_added')).toEqual([
      {
        entity_id: rx.id,
        data: expect.objectContaining({ number: rx.number, mediaType: 'image/jpeg', byteSize: JPEG.length }),
      },
      { entity_id: rx.id, data: expect.objectContaining({ mediaType: 'application/pdf' }) },
    ]);

    const file = await as(app, auditor, 'get', `/prescriptions/${rx.id}/attachments/${res.body.id}`)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(file.headers['cache-control']).toBe('private, no-store');
    expect(file.headers['content-disposition']).toBe(
      `inline; filename="___ photo.jpg"; filename*=UTF-8''${encodeURIComponent('ማዘዣ photo.jpg')}`,
    );
    expect(Buffer.compare(file.body as Buffer, JPEG)).toBe(0);
    const other = await enter();
    expect((await as(app, auditor, 'get', `/prescriptions/${other.id}/attachments/${res.body.id}`)).status).toBe(404);
    expect(await pgErrorCode(db.deleteFrom('attachment').execute())).toBe('42501');
  });

  it('refuses a file that is not a photo or scan, or not what it says it is, or too large', async () => {
    const rx = await enter();
    const refused = async (file: Buffer, type: string) => {
      const res = await upload(rx.id, file, type);
      return [res.status, res.body.error?.code, res.body.error?.message];
    };
    expect(await refused(Buffer.from('hello'), 'text/plain')).toEqual([
      400,
      'VALIDATION_FAILED',
      'Attach a JPEG, PNG or WebP photo, or a PDF scan',
    ]);
    expect(await refused(PDF, 'image/png')).toEqual([400, 'VALIDATION_FAILED', 'The file is not a image/png file']);
    expect(await refused(Buffer.alloc(5 * 1024 * 1024 + 1, 0xff), 'image/jpeg')).toEqual([
      413,
      'PAYLOAD_TOO_LARGE',
      'The file is larger than 5 MB',
    ]);
    expect(await refused(Buffer.alloc(5 * 1024 * 1024 + 2, 0xff), 'image/jpeg')).toEqual([
      413,
      'PAYLOAD_TOO_LARGE',
      'The request body is too large',
    ]);
    expect((await upload(crypto.randomUUID(), JPEG, 'image/jpeg')).status).toBe(404);
  });

  it('keeps at most 10 files on a prescription, and none on a cancelled one', async () => {
    const rx = await enter();
    for (let index = 0; index < 10; index += 1) {
      const res = await upload(rx.id, Buffer.concat([JPEG, Buffer.from([index])]), 'image/jpeg');
      expect(res.status).toBe(201);
    }
    const eleventh = await upload(rx.id, Buffer.concat([JPEG, Buffer.from([99])]), 'image/jpeg');
    expect(eleventh.status).toBe(409);
    expect(eleventh.body.error).toMatchObject({ code: 'ATTACHMENT_LIMIT', details: { limit: 10 } });

    const cancelled = await enter();
    await as(app, technician, 'post', `/prescriptions/${cancelled.id}/cancel`).send({ reason: 'Duplicate' });
    expect((await upload(cancelled.id, JPEG, 'image/jpeg')).body.error).toMatchObject({
      code: 'PRESCRIPTION_STATUS',
    });
  });
});
