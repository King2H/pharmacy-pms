import {
  searchTokens,
  type AddPatientAllergyRequest,
  type AllergyCheck,
  type AllergyWarning,
  type AllergyRecord,
  type AllergyStatus,
  type Patient,
  type PatientIdType,
  type PatientQuery,
} from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

function patientQuery(db: Queryable) {
  return db
    .selectFrom('patient')
    .select([
      'id',
      'code',
      'full_name as fullName',
      sql<Patient['sex']>`sex`.as('sex'),
      sql<string>`birth_date::text`.as('birthDate'),
      'birth_date_estimated as birthDateEstimated',
      'phone',
      sql<PatientIdType | null>`id_type`.as('idType'),
      'id_number as idNumber',
      'address',
      sql<AllergyRecord>`patient_allergy_record(id)`.as('allergyRecord'),
      'allergies as earlierAllergyNotes',
      'notes',
      'is_active as isActive',
    ]);
}

export async function findPatient(db: Queryable, id: string): Promise<Patient | undefined> {
  return patientQuery(db).where('id', '=', id).executeTakeFirst();
}

/** `%`, `_` and `\` typed in a search are matched as themselves. */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/**
 * Patients matching a query, a page at a time. Every word of the search must appear somewhere in the patient's
 * name, number, phone or ID number, with Ethiopic homophones alike. Names that start with the first word come
 * first, then by name.
 */
export async function findPatients(
  db: Queryable,
  query: PatientQuery,
): Promise<{ patients: Patient[]; total: number }> {
  const tokens = query.search ? searchTokens(query.search) : [];
  let filtered = patientQuery(db);
  for (const token of tokens) filtered = filtered.where(sql<boolean>`search_text LIKE ${containing(token)}`);
  if (query.status !== 'all') filtered = filtered.where('is_active', '=', query.status === 'active');
  let ordered = filtered;
  const first = tokens[0];
  if (first !== undefined) {
    ordered = ordered.orderBy(
      sql`pms_search_key(full_name) LIKE ${`${first.replace(/[\\%_]/g, '\\$&')}%`} OR code = upper(${first})`,
      'desc',
    );
  }
  const [patients, count] = await Promise.all([
    ordered
      .orderBy(sql`lower(full_name)`)
      .orderBy('code')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    filtered
      .clearSelect()
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow(),
  ]);
  return { patients, total: Number(count.total) };
}

/** The patient that has this ID document already, other than `exceptId`. */
export async function patientWithIdDocument(
  db: Queryable,
  idType: PatientIdType,
  idNumber: string,
  exceptId?: string,
): Promise<{ code: string } | undefined> {
  let query = db
    .selectFrom('patient')
    .select('code')
    .where('id_type', '=', idType)
    .where(sql<boolean>`upper(id_number) = upper(${idNumber})`);
  if (exceptId) query = query.where('id', '<>', exceptId);
  return query.executeTakeFirst();
}

/** The next number of the P000001 series. */
export async function nextPatientCode(db: Queryable): Promise<string> {
  const { rows } = await sql<{ code: string }>`
    SELECT 'P' || lpad(nextval('patient_code_seq')::text, 6, '0') AS code`.execute(db);
  return (rows[0] as { code: string }).code;
}

export type PatientRow = Omit<Patient, 'id' | 'code' | 'isActive' | 'allergyRecord' | 'earlierAllergyNotes'>;

const COLUMNS = {
  fullName: 'full_name',
  sex: 'sex',
  birthDate: 'birth_date',
  birthDateEstimated: 'birth_date_estimated',
  phone: 'phone',
  idType: 'id_type',
  idNumber: 'id_number',
  address: 'address',
  earlierAllergyNotes: 'allergies',
  notes: 'notes',
  isActive: 'is_active',
} as const;

export async function insertPatient(
  db: Queryable,
  code: string,
  patient: PatientRow,
  userId: string | null,
): Promise<string> {
  const row = await db
    .insertInto('patient')
    .values({
      code,
      full_name: patient.fullName,
      sex: patient.sex,
      birth_date: patient.birthDate,
      birth_date_estimated: patient.birthDateEstimated,
      phone: patient.phone,
      id_type: patient.idType,
      id_number: patient.idNumber,
      address: patient.address,
      notes: patient.notes,
      created_by: userId,
      updated_by: userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updatePatient(
  db: Queryable,
  id: string,
  changes: Partial<Omit<Patient, 'id' | 'code' | 'allergyRecord'>> & { userId: string | null },
): Promise<void> {
  const set: Record<string, unknown> = { updated_by: changes.userId };
  for (const [field, column] of Object.entries(COLUMNS)) {
    const value = changes[field as keyof typeof COLUMNS];
    if (value !== undefined) set[column] = value;
  }
  await db.updateTable('patient').set(set).where('id', '=', id).execute();
}

/** The patient's allergy status, locked: allergy changes and acknowledgements of one patient go one at a time. */
export async function lockAllergyStatus(
  db: Queryable,
  patientId: string,
): Promise<{ status: AllergyStatus; isActive: boolean } | undefined> {
  return db
    .selectFrom('patient')
    .select([sql<AllergyStatus>`allergy_status`.as('status'), 'is_active as isActive'])
    .where('id', '=', patientId)
    .forUpdate()
    .executeTakeFirst();
}

/** The status, changed now by `userId` (no one, when it goes back to not recorded). */
export async function setAllergyStatus(
  db: Queryable,
  patientId: string,
  status: AllergyStatus,
  userId: string | null,
): Promise<void> {
  const recorded = status !== 'not_recorded';
  await db
    .updateTable('patient')
    .set({
      allergy_status: status,
      allergy_status_at: recorded ? sql<Date>`now()` : null,
      allergy_status_by: recorded ? userId : null,
      updated_by: userId,
    })
    .where('id', '=', patientId)
    .execute();
}

export async function insertAllergy(
  db: Queryable,
  patientId: string,
  entry: AddPatientAllergyRequest,
  userId: string,
): Promise<string> {
  const row = await db
    .insertInto('patient_allergy')
    .values({
      patient_id: patientId,
      generic_id: entry.genericId ?? null,
      substance_text: entry.substance ?? null,
      reaction_type: entry.reactionType,
      reaction: entry.reaction,
      severity: entry.severity,
      source: entry.source,
      recorded_by: userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/** An entry of the patient not removed, or undefined. */
export async function findCurrentAllergy(
  db: Queryable,
  patientId: string,
  allergyId: string,
): Promise<{ id: string; genericId: string | null } | undefined> {
  return db
    .selectFrom('patient_allergy')
    .select(['id', 'generic_id as genericId'])
    .where('id', '=', allergyId)
    .where('patient_id', '=', patientId)
    .where('removed_at', 'is', null)
    .executeTakeFirst();
}

/** The patient's entry for this generic not removed, if any. */
export async function findCurrentAllergyToGeneric(
  db: Queryable,
  patientId: string,
  genericId: string,
): Promise<{ id: string } | undefined> {
  return db
    .selectFrom('patient_allergy')
    .select('id')
    .where('patient_id', '=', patientId)
    .where('generic_id', '=', genericId)
    .where('removed_at', 'is', null)
    .executeTakeFirst();
}

export async function countCurrentAllergies(db: Queryable, patientId: string): Promise<number> {
  const row = await db
    .selectFrom('patient_allergy')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('patient_id', '=', patientId)
    .where('removed_at', 'is', null)
    .executeTakeFirstOrThrow();
  return Number(row.n);
}

export async function markAllergyRemoved(
  db: Queryable,
  allergyId: string,
  userId: string,
  reason: string,
): Promise<void> {
  await db
    .updateTable('patient_allergy')
    .set({ removed_by: userId, removed_at: sql<Date>`now()`, removed_reason: reason })
    .where('id', '=', allergyId)
    .execute();
}

/** The allergy record under a share lock: it cannot change before the verifying transaction commits. */
export async function findAllergyRecordForCheck(db: Queryable, patientId: string): Promise<AllergyRecord | undefined> {
  const row = await db
    .selectFrom('patient')
    .select(sql<AllergyRecord>`patient_allergy_record(id)`.as('record'))
    .where('id', '=', patientId)
    .forShare()
    .executeTakeFirst();
  return row?.record;
}

export async function insertAllergyCheck(
  db: Queryable,
  check: {
    patientId: string;
    status: string;
    recordAt: string;
    warnings: readonly AllergyWarning[];
    override: { reason: string; note: string } | null | undefined;
  },
  document: { branchId: string; saleId?: string; dispensingOrderId?: string; checkedBy: string },
): Promise<void> {
  await db
    .insertInto('allergy_check')
    .values({
      branch_id: document.branchId,
      patient_id: check.patientId,
      sale_id: document.saleId ?? null,
      dispensing_order_id: document.dispensingOrderId ?? null,
      status: check.status,
      record_at: check.recordAt,
      warnings: JSON.stringify(check.warnings),
      override_reason: check.override?.reason ?? null,
      override_note: check.override?.note ?? null,
      checked_by: document.checkedBy,
    })
    .execute();
}

/**
 * The check kept with a sale, else with the dispensing order the sale paid; or with an order. `recordAt` keeps the
 * microseconds, as the allergy record's `changedAt` does.
 */
export async function findAllergyCheck(
  db: Queryable,
  document: { saleId?: string; dispensingOrderId?: string },
): Promise<AllergyCheck | undefined> {
  let query = db
    .selectFrom('allergy_check as c')
    .innerJoin('app_user as u', 'u.id', 'c.checked_by')
    .select([
      sql<AllergyCheck['status']>`c.status`.as('status'),
      sql<string>`to_char(c.record_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as('recordAt'),
      sql<AllergyWarning[]>`c.warnings`.as('warnings'),
      sql<AllergyCheck['override']>`CASE WHEN c.override_reason IS NULL THEN NULL
        ELSE json_build_object('reason', c.override_reason, 'note', c.override_note) END`.as('override'),
      sql<AllergyCheck['checkedBy']>`json_build_object('id', u.id, 'name', u.full_name)`.as('checkedBy'),
      sql<string>`to_char(c.checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`.as('checkedAt'),
    ]);
  if (document.saleId) {
    const saleId = document.saleId;
    query = query.where((eb) =>
      eb.or([
        eb('c.sale_id', '=', saleId),
        eb(
          'c.dispensing_order_id',
          '=',
          eb.selectFrom('dispensing_order as o').select('o.id').where('o.sale_id', '=', saleId),
        ),
      ]),
    );
  } else {
    query = query.where('c.dispensing_order_id', '=', document.dispensingOrderId as string);
  }
  return query.executeTakeFirst();
}
