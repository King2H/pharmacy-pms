import {
  allergyCheckProblem,
  allergyWarnings,
  type AllergyCheck,
  type AllergyCheckInput,
  type AllergyRecord,
  type AllergyWarning,
  type DispensedProduct,
} from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { AppError } from '../../lib/errors.js';
import { findAllergyRecordForCheck, findAllergyCheck, insertAllergyCheck } from './patients.repository.js';

/** An allergy check that passed, to be kept with the document once it exists. */
export interface PassedAllergyCheck {
  patientId: string;
  status: 'no_known' | 'recorded';
  recordAt: string;
  warnings: AllergyWarning[];
  override: AllergyCheckInput['override'] | null;
}

/**
 * The allergy check at verification (#160, CA-04 §4.1), in the verifying transaction. The patient's allergy record is
 * read under a share lock, so it cannot change between the check and the commit. Refused with ALLERGY_CHECK_REQUIRED
 * (the record and any warnings in `details`) unless the pharmacist acknowledged the record as it stands and, for an
 * exact generic match, overrode it with a reason and a note. The warnings name what the patient is allergic to: they
 * are in the refusal only for a requester who may see patients (`disclose`).
 */
export async function checkAllergies(
  tx: Queryable,
  request: {
    patientId: string;
    products: readonly DispensedProduct[];
    input: AllergyCheckInput | undefined;
    disclose: boolean;
  },
): Promise<PassedAllergyCheck> {
  const record = (await findAllergyRecordForCheck(tx, request.patientId)) as AllergyRecord;
  const warnings = allergyWarnings(record, request.products);
  const problem = allergyCheckProblem(record, warnings, request.input);
  if (problem) {
    throw new AppError('ALLERGY_CHECK_REQUIRED', MESSAGES[problem], {
      reason: problem,
      status: record.status,
      changedAt: record.changedAt,
      ...(request.disclose ? { warnings } : {}),
    });
  }
  return {
    patientId: request.patientId,
    status: record.status as PassedAllergyCheck['status'],
    recordAt: record.changedAt as string,
    warnings,
    override: warnings.length > 0 ? (request.input?.override ?? null) : null,
  };
}

const MESSAGES = {
  not_recorded: "The patient's allergies are not recorded: ask the patient and record them first",
  not_acknowledged: "Acknowledge the patient's allergy record",
  changed: "The patient's allergy record changed: review it again",
  override_required: 'A medicine matches a recorded allergy: give the reason to go on',
} as const;

/** Keeps a passed check with the sale or dispensing order it verified. */
export async function recordAllergyCheck(
  tx: Queryable,
  check: PassedAllergyCheck,
  document: { branchId: string; saleId?: string; dispensingOrderId?: string; checkedBy: string },
): Promise<void> {
  await insertAllergyCheck(tx, check, document);
}

/** The check kept with a sale, or with the dispensing order the sale paid, or with an order. */
export async function allergyCheckOf(
  db: Queryable,
  document: { saleId?: string; dispensingOrderId?: string },
): Promise<AllergyCheck | null> {
  return (await findAllergyCheck(db, document)) ?? null;
}

/**
 * What the verification's audit event records of the check: the status seen, how many warnings and the override's
 * reason. Not the substances, the generics or the note: the audit log has readers who may not see patient records.
 */
export function allergyAudit(check: PassedAllergyCheck): {
  allergyStatus: PassedAllergyCheck['status'];
  allergyWarnings: number;
  allergyOverride: string | null;
} {
  return {
    allergyStatus: check.status,
    allergyWarnings: check.warnings.length,
    allergyOverride: check.override?.reason ?? null,
  };
}
