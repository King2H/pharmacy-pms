import type { AllergyStatus } from '@pms/shared';

/**
 * The allergy status that follows a change to a patient's entries (#160, CA-04 §4.1). An entry makes the patient
 * *recorded*. Removing the last one (made in error) does not make them *no known allergies*: nobody confirmed that,
 * so they go back to *not recorded* and are asked again.
 */
export function statusAfterEntries(remaining: number): AllergyStatus {
  return remaining > 0 ? 'recorded' : 'not_recorded';
}

/** Why *no known allergies* cannot be confirmed now, or null when it can. */
export function noKnownRefusal(status: AllergyStatus): string | null {
  return status === 'recorded' ? 'The patient has allergy entries; remove those made in error first' : null;
}
