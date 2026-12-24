import type { PrescriptionKind } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { AppError, ValidationError } from '../../lib/errors.js';
import { dispensingProblem, missingControlledDetails, type DispensingLine } from './dispensing.policy.js';
import { addDispensed, itemBalances, lockForDispensing } from './prescriptions.repository.js';

export type { DispensingLine } from './dispensing.policy.js';
export { verifyingPermission } from './dispensing.policy.js';

/** An issue at a field of the sale request, which is what dispensing checks (`lines.N.prescriptionItemId`). */
const saleFieldError = (path: (string | number)[], message: string) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

/** The prescription a sale or order dispenses from, with the patient it is for (their allergies are checked, #160). */
export interface DispensedPrescription {
  id: string;
  number: string;
  kind: PrescriptionKind;
  patientId: string;
}

/**
 * Checks that lines may be dispensed from a prescription (#112, FR-RX-4), giving nothing: the prescription is locked,
 * must be open or partly dispensed on `today` (PRESCRIPTION_STATUS), each line must be the medicine of one of its
 * items within the item's balance (PRESCRIPTION_BALANCE_EXCEEDED), and a controlled medicine needs a controlled
 * prescription with the details R4 asks for (CONTROLLED_DETAILS_MISSING). A dispensing order (#113) is checked so
 * when it is prepared and verified; it is dispensed when it is paid.
 */
export async function checkDispensing(
  tx: Queryable,
  request: { prescriptionId: string; today: string; lines: readonly DispensingLine[] },
): Promise<DispensedPrescription> {
  const prescription = await lockForDispensing(tx, request.prescriptionId);
  if (!prescription) throw saleFieldError(['prescriptionId'], 'No such prescription');
  const refuse = (reason: 'cancelled' | 'dispensed' | 'expired', message: string) =>
    new AppError('PRESCRIPTION_STATUS', message, { reason, number: prescription.number });
  if (prescription.cancelledAt) throw refuse('cancelled', `Prescription ${prescription.number} was cancelled`);
  const items = await itemBalances(tx, prescription.id);
  if (items.every((item) => item.balance === 0)) {
    throw refuse('dispensed', `Everything on prescription ${prescription.number} was dispensed`);
  }
  if (prescription.validUntil < request.today) {
    throw refuse('expired', `Prescription ${prescription.number} expired on ${prescription.validUntil}`);
  }

  const problem = dispensingProblem(prescription.kind, items, request.lines);
  if (problem) {
    const field = ['lines', problem.line, 'prescriptionItemId'];
    switch (problem.kind) {
      case 'not_an_item':
        throw saleFieldError(field, 'Not an item of this prescription');
      case 'not_prescribed':
        throw saleFieldError(field, 'Not the medicine prescribed on this item');
      case 'controlled_on_normal':
        throw saleFieldError(field, 'A controlled medicine is given only on a controlled-medicine prescription');
      case 'balance_exceeded':
        throw new AppError('PRESCRIPTION_BALANCE_EXCEEDED', 'More than is left on the prescription item', {
          line: problem.line,
          balance: problem.balance,
        });
    }
  }
  if (request.lines.some((line) => line.productClass === 'controlled')) {
    const missing = missingControlledDetails(prescription);
    if (missing.length > 0) {
      throw new AppError(
        'CONTROLLED_DETAILS_MISSING',
        "A controlled medicine needs the prescriber's licence number and the patient's ID document",
        { missing, number: prescription.number },
      );
    }
  }

  return {
    id: prescription.id,
    number: prescription.number,
    kind: prescription.kind,
    patientId: prescription.patientId,
  };
}

/**
 * Dispenses lines of a sale from a prescription, in the sale's transaction: checked as `checkDispensing` does, then
 * what each item gave is added to its `dispensed_quantity`.
 */
export async function dispense(
  tx: Queryable,
  request: { prescriptionId: string; today: string; lines: readonly DispensingLine[] },
): Promise<DispensedPrescription> {
  const prescription = await checkDispensing(tx, request);
  const given = new Map<string, number>();
  for (const line of request.lines) given.set(line.itemId, (given.get(line.itemId) ?? 0) + line.baseQuantity);
  for (const [itemId, quantity] of given) await addDispensed(tx, itemId, quantity);
  return prescription;
}

/** Gives back what a voided sale dispensed (#92, #112): the items' balances are as before the sale. */
export async function giveBackDispensed(
  tx: Queryable,
  lines: readonly { itemId: string; baseQuantity: number }[],
): Promise<void> {
  const given = new Map<string, number>();
  for (const line of lines) given.set(line.itemId, (given.get(line.itemId) ?? 0) + line.baseQuantity);
  for (const [itemId, quantity] of given) await addDispensed(tx, itemId, -quantity);
}
