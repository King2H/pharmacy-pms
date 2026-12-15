import type { PermissionCode, PrescriptionKind, ProductClass } from '@pms/shared';

/**
 * What a sale may dispense from a prescription (#112, FR-RX-4, R3–R4). Pure rules: the service gathers the facts
 * and turns a problem into the error that names the sale's line.
 */

export interface DispensingLine {
  /** The line's index in the sale. */
  line: number;
  productId: string;
  genericId: string | null;
  productClass: ProductClass;
  baseQuantity: number;
  itemId: string;
}

export interface ItemToDispense {
  id: string;
  productId: string | null;
  genericId: string | null;
  /** Base units still to give: quantity × (refills + 1) less what was given. */
  balance: number;
}

export type DispensingProblem =
  | { kind: 'not_an_item'; line: number }
  | { kind: 'not_prescribed'; line: number }
  | { kind: 'controlled_on_normal'; line: number }
  | { kind: 'balance_exceeded'; line: number; balance: number };

/**
 * The first reason the lines cannot be dispensed from the prescription, if any. Each names an item of it; the
 * product is the one prescribed, or a brand of the generic prescribed; a controlled medicine is given only on a
 * controlled prescription; and the lines of an item, added up, take at most its balance.
 */
export function dispensingProblem(
  kind: PrescriptionKind,
  items: readonly ItemToDispense[],
  lines: readonly DispensingLine[],
): DispensingProblem | null {
  const byId = new Map(items.map((item) => [item.id, item]));
  const taken = new Map<string, number>();
  for (const line of lines) {
    const item = byId.get(line.itemId);
    if (!item) return { kind: 'not_an_item', line: line.line };
    const prescribed = item.productId !== null ? item.productId === line.productId : item.genericId === line.genericId;
    if (!prescribed) return { kind: 'not_prescribed', line: line.line };
    if (line.productClass === 'controlled' && kind !== 'controlled') {
      return { kind: 'controlled_on_normal', line: line.line };
    }
    const total = (taken.get(item.id) ?? 0) + line.baseQuantity;
    if (total > item.balance) return { kind: 'balance_exceeded', line: line.line, balance: item.balance };
    taken.set(item.id, total);
  }
  return null;
}

/** What the verifying pharmacist needs: rx.controlled when a controlled medicine is given, rx.dispense otherwise. */
export function verifyingPermission(classes: readonly ProductClass[]): PermissionCode {
  return classes.includes('controlled') ? 'rx.controlled' : 'rx.dispense';
}

export type ControlledDetail = 'prescriberLicence' | 'patientIdDocument';

/**
 * The details R4 asks for that a controlled prescription lacks: the prescriber's licence number and the patient's
 * ID document. Its serial number is always there (the database requires it).
 */
export function missingControlledDetails(facts: {
  prescriberLicence: string | null;
  patientIdNumber: string | null;
}): ControlledDetail[] {
  const missing: ControlledDetail[] = [];
  if (facts.prescriberLicence === null) missing.push('prescriberLicence');
  if (facts.patientIdNumber === null) missing.push('patientIdDocument');
  return missing;
}
