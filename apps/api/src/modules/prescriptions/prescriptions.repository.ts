import {
  searchTokens,
  type Attachment,
  type AttachmentMediaType,
  type Prescription,
  type PrescriptionItem,
  type PrescriptionKind,
  type PrescriptionQuery,
  type PrescriptionState,
  type PrescriptionSummary,
} from '@pms/shared';
import { sql, type RawBuilder } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** `%`, `_` and `\` typed in a search are matched as themselves. */
const escaped = (text: string) => text.replace(/[\\%_]/g, '\\$&');
const containing = (text: string) => `%${escaped(text)}%`;

/**
 * A prescription's state on `today`: cancelled; dispensed when nothing is left on any item; expired once its last
 * valid day has passed; partly dispensed when something was given; otherwise open.
 */
function stateOn(today: string): RawBuilder<PrescriptionState> {
  return sql<PrescriptionState>`CASE
    WHEN rx.cancelled_at IS NOT NULL THEN 'cancelled'
    WHEN NOT EXISTS (SELECT 1 FROM prescription_item i WHERE i.prescription_id = rx.id
                     AND i.dispensed_quantity < i.quantity * (i.refills + 1)) THEN 'dispensed'
    WHEN rx.valid_until < ${today}::date THEN 'expired'
    WHEN EXISTS (SELECT 1 FROM prescription_item i WHERE i.prescription_id = rx.id
                 AND i.dispensed_quantity > 0) THEN 'partly_dispensed'
    ELSE 'open' END`;
}

const iso = (column: string) => sql<string>`to_char(${sql.ref(column)}, 'YYYY-MM-DD')`;
const instant = (column: string) =>
  sql<string>`to_char(${sql.ref(column)} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

function summaryQuery(db: Queryable, today: string) {
  return db
    .selectFrom('prescription as rx')
    .innerJoin('patient as pt', 'pt.id', 'rx.patient_id')
    .innerJoin('prescriber as pr', 'pr.id', 'rx.prescriber_id')
    .select([
      'rx.id',
      'rx.number',
      sql<PrescriptionSummary['patient']>`json_build_object('id', pt.id, 'code', pt.code, 'fullName', pt.full_name)`.as(
        'patient',
      ),
      sql<PrescriptionSummary['prescriber']>`json_build_object('id', pr.id, 'fullName', pr.full_name,
        'licenceNumber', pr.licence_number)`.as('prescriber'),
      iso('rx.issue_date').as('issueDate'),
      iso('rx.valid_until').as('validUntil'),
      sql<PrescriptionKind>`rx.kind`.as('kind'),
      'rx.serial_number as serialNumber',
      stateOn(today).as('state'),
      sql<number>`(SELECT count(*)::int FROM prescription_item i WHERE i.prescription_id = rx.id)`.as('itemCount'),
    ]);
}

/** The register: prescriptions matching a query, newest first, a page at a time. */
export async function findPrescriptions(
  db: Queryable,
  query: PrescriptionQuery,
  today: string,
): Promise<{ prescriptions: PrescriptionSummary[]; total: number }> {
  let filtered = summaryQuery(db, today);
  for (const token of query.search ? searchTokens(query.search) : []) {
    const like = containing(token);
    filtered = filtered.where(
      sql<boolean>`(pms_search_key(rx.number || ' ' || coalesce(rx.serial_number, '')) LIKE ${like}
        OR pt.search_text LIKE ${like} OR pr.search_text LIKE ${like})`,
    );
  }
  if (query.kind) filtered = filtered.where('rx.kind', '=', query.kind);
  if (query.patientId) filtered = filtered.where('rx.patient_id', '=', query.patientId);
  if (query.state === 'active') {
    filtered = filtered.where(sql<boolean>`${stateOn(today)} IN ('open', 'partly_dispensed')`);
  } else if (query.state !== 'all') {
    filtered = filtered.where(sql<boolean>`${stateOn(today)} = ${query.state}`);
  }
  const [prescriptions, count] = await Promise.all([
    filtered
      .orderBy('rx.issue_date', 'desc')
      .orderBy('rx.created_at', 'desc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    filtered
      .clearSelect()
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow(),
  ]);
  return { prescriptions, total: Number(count.total) };
}

type PrescriptionHeader = Omit<Prescription, 'items' | 'attachments'>;

async function findHeader(db: Queryable, id: string, today: string): Promise<PrescriptionHeader | undefined> {
  return db
    .selectFrom('prescription as rx')
    .innerJoin('branch as b', 'b.id', 'rx.branch_id')
    .innerJoin('patient as pt', 'pt.id', 'rx.patient_id')
    .innerJoin('prescriber as pr', 'pr.id', 'rx.prescriber_id')
    .leftJoin('health_facility as f', 'f.id', 'rx.facility_id')
    .leftJoin('app_user as cu', 'cu.id', 'rx.created_by')
    .leftJoin('app_user as xu', 'xu.id', 'rx.cancelled_by')
    .select([
      'rx.id',
      'rx.number',
      sql<
        Prescription['branch']
      >`json_build_object('id', b.id, 'code', b.code, 'nameEn', b.name_en, 'nameAm', b.name_am)`.as('branch'),
      sql<Prescription['patient']>`json_build_object('id', pt.id, 'code', pt.code, 'fullName', pt.full_name,
        'sex', pt.sex, 'birthDate', to_char(pt.birth_date, 'YYYY-MM-DD'), 'allergies', pt.allergies)`.as('patient'),
      sql<Prescription['prescriber']>`json_build_object('id', pr.id, 'fullName', pr.full_name,
        'licenceNumber', pr.licence_number)`.as('prescriber'),
      sql<Prescription['facility']>`CASE WHEN f.id IS NULL THEN NULL
        ELSE json_build_object('id', f.id, 'name', f.name, 'town', f.town) END`.as('facility'),
      iso('rx.issue_date').as('issueDate'),
      sql<PrescriptionKind>`rx.kind`.as('kind'),
      'rx.serial_number as serialNumber',
      iso('rx.valid_until').as('validUntil'),
      'rx.notes',
      stateOn(today).as('state'),
      sql<Prescription['cancellation']>`CASE WHEN rx.cancelled_at IS NULL THEN NULL
        ELSE json_build_object('at', to_char(rx.cancelled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'by', xu.full_name, 'reason', rx.cancel_reason) END`.as('cancellation'),
      instant('rx.created_at').as('createdAt'),
      'cu.full_name as createdBy',
    ])
    .where('rx.id', '=', id)
    .executeTakeFirst();
}

export async function findItems(db: Queryable, prescriptionId: string): Promise<PrescriptionItem[]> {
  return db
    .selectFrom('prescription_item as i')
    .leftJoin('generic as g', 'g.id', 'i.generic_id')
    .leftJoin('product as p', 'p.id', 'i.product_id')
    .leftJoin('administration_route as r', 'r.id', 'i.route_id')
    .select([
      'i.id',
      'i.line_no as lineNo',
      sql<PrescriptionItem['generic']>`CASE WHEN g.id IS NULL THEN NULL
        ELSE json_build_object('id', g.id, 'innName', g.inn_name) END`.as('generic'),
      sql<PrescriptionItem['product']>`CASE WHEN p.id IS NULL THEN NULL
        ELSE json_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name,
          'productClass', p.product_class) END`.as('product'),
      'i.dose',
      'i.frequency',
      'i.duration',
      sql<PrescriptionItem['route']>`CASE WHEN r.id IS NULL THEN NULL
        ELSE json_build_object('id', r.id, 'code', r.code, 'nameEn', r.name_en, 'nameAm', r.name_am) END`.as('route'),
      'i.quantity',
      'i.refills',
      'i.dispensed_quantity as dispensedQuantity',
      sql<number>`greatest(0, i.quantity * (i.refills + 1) - i.dispensed_quantity)`.as('balance'),
      'i.instructions',
    ])
    .where('i.prescription_id', '=', prescriptionId)
    .orderBy('i.line_no')
    .execute();
}

export async function findAttachments(db: Queryable, prescriptionId: string): Promise<Attachment[]> {
  return db
    .selectFrom('attachment')
    .select([
      'id',
      'file_name as fileName',
      sql<AttachmentMediaType>`media_type`.as('mediaType'),
      'byte_size as byteSize',
      instant('created_at').as('createdAt'),
    ])
    .where('owner_type', '=', 'prescription')
    .where('owner_id', '=', prescriptionId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
}

export async function findPrescription(db: Queryable, id: string, today: string): Promise<Prescription | undefined> {
  const header = await findHeader(db, id, today);
  if (!header) return undefined;
  const [items, attachments] = await Promise.all([findItems(db, id), findAttachments(db, id)]);
  return { ...header, items, attachments };
}

/** The stored row a change starts from, locked for the transaction. */
export async function lockPrescription(db: Queryable, id: string) {
  return db
    .selectFrom('prescription')
    .select(['id', 'number', 'kind', 'cancelled_at as cancelledAt'])
    .where('id', '=', id)
    .forUpdate()
    .executeTakeFirst();
}

/**
 * Whether anything was ever dispensed on the prescription: something is given, or a sale named one of its items
 * (a void gives the quantity back, but the sale still names the item).
 */
export async function dispensingStarted(db: Queryable, prescriptionId: string): Promise<boolean> {
  const row = await db
    .selectFrom('prescription_item as i')
    .select(
      sql<boolean>`bool_or(i.dispensed_quantity > 0
      OR EXISTS (SELECT 1 FROM sale_line l WHERE l.prescription_item_id = i.id))`.as('started'),
    )
    .where('i.prescription_id', '=', prescriptionId)
    .executeTakeFirstOrThrow();
  return row.started === true;
}

/** The facts dispensing checks, with the prescription locked: dispensings of one prescription wait for each other. */
export async function lockForDispensing(db: Queryable, id: string) {
  return db
    .selectFrom('prescription as rx')
    .innerJoin('patient as pt', 'pt.id', 'rx.patient_id')
    .innerJoin('prescriber as pr', 'pr.id', 'rx.prescriber_id')
    .select([
      'rx.id',
      'rx.number',
      sql<PrescriptionKind>`rx.kind`.as('kind'),
      iso('rx.valid_until').as('validUntil'),
      'rx.cancelled_at as cancelledAt',
      'pr.licence_number as prescriberLicence',
      'pt.id_number as patientIdNumber',
    ])
    .where('rx.id', '=', id)
    .forUpdate('rx')
    .executeTakeFirst();
}

/** The prescription's items with what is left to give on each, in base units. */
export async function itemBalances(
  db: Queryable,
  prescriptionId: string,
): Promise<{ id: string; productId: string | null; genericId: string | null; balance: number }[]> {
  return db
    .selectFrom('prescription_item')
    .select([
      'id',
      'product_id as productId',
      'generic_id as genericId',
      sql<number>`greatest(0, quantity * (refills + 1) - dispensed_quantity)`.as('balance'),
    ])
    .where('prescription_id', '=', prescriptionId)
    .execute();
}

/** Adds to what was given on an item (a negative quantity gives it back); the database keeps it within bounds. */
export async function addDispensed(db: Queryable, itemId: string, baseQuantity: number): Promise<void> {
  await db
    .updateTable('prescription_item')
    .set((eb) => ({ dispensed_quantity: eb('dispensed_quantity', '+', baseQuantity) }))
    .where('id', '=', itemId)
    .execute();
}

/** Another prescription, not cancelled, written on the special form with this serial number. */
export async function prescriptionWithSerial(
  db: Queryable,
  serialNumber: string,
  exceptId?: string,
): Promise<{ number: string } | undefined> {
  let query = db
    .selectFrom('prescription')
    .select('number')
    .where(sql<boolean>`upper(serial_number) = upper(${serialNumber})`)
    .where('cancelled_at', 'is', null);
  if (exceptId) query = query.where('id', '<>', exceptId);
  return query.executeTakeFirst();
}

export interface MedicineFacts {
  generics: { id: string; isActive: boolean }[];
  products: { id: string; isActive: boolean; productClass: string }[];
  routes: { id: string; isActive: boolean }[];
}

/** Whether the generics, products and routes an entry names exist and may be newly chosen. */
export async function medicineFacts(
  db: Queryable,
  ids: { genericIds: string[]; productIds: string[]; routeIds: string[] },
): Promise<MedicineFacts> {
  const none = Promise.resolve([]);
  const [generics, products, routes] = await Promise.all([
    ids.genericIds.length === 0
      ? none
      : db.selectFrom('generic').select(['id', 'is_active as isActive']).where('id', 'in', ids.genericIds).execute(),
    ids.productIds.length === 0
      ? none
      : db
          .selectFrom('product')
          .select(['id', 'is_active as isActive', 'product_class as productClass'])
          .where('id', 'in', ids.productIds)
          .execute(),
    ids.routeIds.length === 0
      ? none
      : db
          .selectFrom('administration_route')
          .select(['id', 'is_active as isActive'])
          .where('id', 'in', ids.routeIds)
          .execute(),
  ]);
  return { generics, products, routes };
}

export interface PrescriptionRow {
  patientId: string;
  prescriberId: string;
  facilityId: string | null;
  issueDate: string;
  kind: PrescriptionKind;
  serialNumber: string | null;
  validUntil: string;
  notes: string | null;
}

export interface PrescriptionItemRow {
  genericId: string | null;
  productId: string | null;
  dose: string | null;
  frequency: string | null;
  duration: string | null;
  routeId: string | null;
  quantity: number;
  refills: number;
  instructions: string | null;
}

const headerColumns = (row: PrescriptionRow) => ({
  patient_id: row.patientId,
  prescriber_id: row.prescriberId,
  facility_id: row.facilityId,
  issue_date: row.issueDate,
  kind: row.kind,
  serial_number: row.serialNumber,
  valid_until: row.validUntil,
  notes: row.notes,
});

export async function insertPrescription(
  db: Queryable,
  row: PrescriptionRow & { branchId: string; number: string; userId: string | null },
): Promise<string> {
  const inserted = await db
    .insertInto('prescription')
    .values({
      ...headerColumns(row),
      branch_id: row.branchId,
      number: row.number,
      created_by: row.userId,
      updated_by: row.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return inserted.id;
}

export async function updatePrescription(
  db: Queryable,
  id: string,
  row: PrescriptionRow & { userId: string | null },
): Promise<void> {
  await db
    .updateTable('prescription')
    .set({ ...headerColumns(row), updated_by: row.userId })
    .where('id', '=', id)
    .execute();
}

/** The prescription's items, in the order given (any earlier ones are replaced: nothing was given of them). */
export async function replaceItems(db: Queryable, prescriptionId: string, items: PrescriptionItemRow[]): Promise<void> {
  await db.deleteFrom('prescription_item').where('prescription_id', '=', prescriptionId).execute();
  await db
    .insertInto('prescription_item')
    .values(
      items.map((item, index) => ({
        prescription_id: prescriptionId,
        line_no: index + 1,
        generic_id: item.genericId,
        product_id: item.productId,
        dose: item.dose,
        frequency: item.frequency,
        duration: item.duration,
        route_id: item.routeId,
        quantity: item.quantity,
        refills: item.refills,
        instructions: item.instructions,
      })),
    )
    .execute();
}

export async function cancelPrescription(
  db: Queryable,
  id: string,
  input: { reason: string; userId: string | null },
): Promise<void> {
  await db
    .updateTable('prescription')
    .set({
      cancelled_at: sql`now()`,
      cancelled_by: input.userId,
      cancel_reason: input.reason,
      updated_by: input.userId,
    })
    .where('id', '=', id)
    .execute();
}

// Attachments

export async function countAttachments(db: Queryable, prescriptionId: string): Promise<number> {
  const row = await db
    .selectFrom('attachment')
    .select((eb) => eb.fn.countAll<string>().as('count'))
    .where('owner_type', '=', 'prescription')
    .where('owner_id', '=', prescriptionId)
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

export async function attachmentWithHash(
  db: Queryable,
  prescriptionId: string,
  sha256: string,
): Promise<Attachment | undefined> {
  const found = await db
    .selectFrom('attachment')
    .select('id')
    .where('owner_type', '=', 'prescription')
    .where('owner_id', '=', prescriptionId)
    .where('sha256', '=', sha256)
    .executeTakeFirst();
  if (!found) return undefined;
  return (await findAttachments(db, prescriptionId)).find((attachment) => attachment.id === found.id);
}

export async function insertAttachment(
  db: Queryable,
  input: {
    prescriptionId: string;
    fileName: string;
    mediaType: AttachmentMediaType;
    sha256: string;
    content: Buffer;
    userId: string | null;
  },
): Promise<string> {
  const row = await db
    .insertInto('attachment')
    .values({
      owner_type: 'prescription',
      owner_id: input.prescriptionId,
      file_name: input.fileName,
      media_type: input.mediaType,
      byte_size: input.content.length,
      sha256: input.sha256,
      content: input.content,
      created_by: input.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function findAttachmentContent(
  db: Queryable,
  prescriptionId: string,
  attachmentId: string,
): Promise<{ fileName: string; mediaType: AttachmentMediaType; content: Buffer } | undefined> {
  return db
    .selectFrom('attachment')
    .select(['file_name as fileName', sql<AttachmentMediaType>`media_type`.as('mediaType'), 'content'])
    .where('owner_type', '=', 'prescription')
    .where('owner_id', '=', prescriptionId)
    .where('id', '=', attachmentId)
    .executeTakeFirst();
}
