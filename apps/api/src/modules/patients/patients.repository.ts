import { searchTokens, type Patient, type PatientIdType, type PatientQuery } from '@pms/shared';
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
      'allergies',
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

export type PatientRow = Omit<Patient, 'id' | 'code' | 'isActive'>;

const COLUMNS = {
  fullName: 'full_name',
  sex: 'sex',
  birthDate: 'birth_date',
  birthDateEstimated: 'birth_date_estimated',
  phone: 'phone',
  idType: 'id_type',
  idNumber: 'id_number',
  address: 'address',
  allergies: 'allergies',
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
      allergies: patient.allergies,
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
  changes: Partial<Omit<Patient, 'id' | 'code'>> & { userId: string | null },
): Promise<void> {
  const set: Record<string, unknown> = { updated_by: changes.userId };
  for (const [field, column] of Object.entries(COLUMNS)) {
    const value = changes[field as keyof typeof COLUMNS];
    if (value !== undefined) set[column] = value;
  }
  await db.updateTable('patient').set(set).where('id', '=', id).execute();
}
