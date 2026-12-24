import { sql } from 'kysely';
import type { Queryable } from '../db/tx.js';

/**
 * Records that a patient has no known allergies (#160), as `PUT /patients/:id/allergy-status` does: a prescription is
 * verified only for a patient whose allergies were asked.
 */
export async function noKnownAllergies(db: Queryable, patientId: string, userId: string): Promise<void> {
  await db
    .updateTable('patient')
    .set({ allergy_status: 'no_known', allergy_status_at: sql`clock_timestamp()`, allergy_status_by: userId })
    .where('id', '=', patientId)
    .execute();
}

/** The pharmacist's acknowledgement of the allergy record of the prescription's patient, as it stands now. */
export async function allergyCheckFor(db: Queryable, prescriptionId: string): Promise<{ recordSeen: string }> {
  const row = await db
    .selectFrom('prescription')
    .select(sql<string>`patient_allergy_record(patient_id) ->> 'changedAt'`.as('recordSeen'))
    .where('id', '=', prescriptionId)
    .executeTakeFirstOrThrow();
  return { recordSeen: row.recordSeen };
}
