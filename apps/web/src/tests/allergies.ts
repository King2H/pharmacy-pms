import type { AllergyRecord } from '@pms/shared';

/** A patient asked and recorded: severe allergy to one generic (coded), and a free-text entry (uncoded). */
export const recordedAllergies: AllergyRecord = {
  status: 'recorded',
  changedAt: '2026-03-01T08:30:00.000000Z',
  changedBy: { id: '0190a6a2-0000-7000-8000-0000000000a1', name: 'Hana Pharmacist' },
  entries: [
    {
      id: '0190a6a2-0000-7000-8000-0000000000a2',
      generic: { id: '0190a6a2-0000-7000-8000-0000000000a3', innName: 'Benzylpenicillin' },
      substance: null,
      reactionType: 'allergy',
      reaction: 'Rash as a child',
      severity: 'severe',
      source: 'patient_reported',
      recordedBy: { id: '0190a6a2-0000-7000-8000-0000000000a1', name: 'Hana Pharmacist' },
      recordedAt: '2026-03-01T08:30:00.000Z',
    },
  ],
};

export const notRecorded: AllergyRecord = { status: 'not_recorded', changedAt: null, changedBy: null, entries: [] };
