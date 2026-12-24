import type { AllergyCheckInput, AllergyCheckProblem, AllergyRecord, AllergyWarning } from './contracts/patients.js';

/** A product on the document, with the generic it is made of (none for a product without one). */
export interface DispensedProduct {
  productId: string;
  brandName: string;
  genericId: string | null;
}

/**
 * The warnings an allergy record raises against what is dispensed (#160, CA-04 §4.1): only an exact match, a current
 * entry coded with the generic of a product. An uncoded entry (free text) is never matched, and neither are
 * ingredients or classes: those need verified compositions and licensed data (CA-15). One warning per entry and
 * product. Shared, so the screen warns by the same rule the server refuses by.
 */
export function allergyWarnings(record: AllergyRecord, products: readonly DispensedProduct[]): AllergyWarning[] {
  const seen = new Set<string>();
  return products.flatMap((product) =>
    record.entries
      .filter((entry) => entry.generic !== null && entry.generic.id === product.genericId)
      .filter((entry) => {
        const key = `${entry.id}:${product.productId}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((entry) => ({
        allergyId: entry.id,
        genericId: entry.generic!.id,
        innName: entry.generic!.innName,
        severity: entry.severity,
        productId: product.productId,
        brandName: product.brandName,
      })),
  );
}

/**
 * What stops the verification, or null when it may go on. A patient never asked is asked first: no acknowledgement
 * stands for that. The pharmacist acknowledges the record as it stands (the version they saw), and a warning never
 * passes silently: it needs an override.
 */
export function allergyCheckProblem(
  record: AllergyRecord,
  warnings: readonly AllergyWarning[],
  input: AllergyCheckInput | undefined,
): AllergyCheckProblem | null {
  if (record.status === 'not_recorded') return 'not_recorded';
  if (!input) return 'not_acknowledged';
  if (input.recordSeen !== record.changedAt) return 'changed';
  if (warnings.length > 0 && !input.override) return 'override_required';
  return null;
}
