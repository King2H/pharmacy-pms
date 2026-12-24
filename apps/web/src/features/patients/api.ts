import type {
  AddPatientAllergyRequest,
  AllergyRecord,
  CreatePatientRequest,
  Patient,
  PatientListResponse,
  PatientQuery,
  UpdatePatientRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export type NewPatient = Partial<CreatePatientRequest> & Pick<CreatePatientRequest, 'fullName' | 'sex'>;

/** An entry as the form sends it (the reaction may be left out). */
export type NewAllergy = Omit<AddPatientAllergyRequest, 'reaction'> & { reaction?: string | null };

export const patientsApi = {
  list: (query: Partial<PatientQuery>, signal?: AbortSignal) =>
    api.get<PatientListResponse>('/patients', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<Patient>(`/patients/${id}`, { signal }),
  create: (body: NewPatient) => api.post<Patient>('/patients', body),
  update: (id: string, body: UpdatePatientRequest) => api.patch<Patient>(`/patients/${id}`, body),
  addAllergy: (id: string, body: NewAllergy) => api.post<AllergyRecord>(`/patients/${id}/allergies`, body),
  removeAllergy: (id: string, allergyId: string, reason: string) =>
    api.post<AllergyRecord>(`/patients/${id}/allergies/${allergyId}/remove`, { reason }),
  confirmNoKnownAllergies: (id: string) =>
    api.put<AllergyRecord>(`/patients/${id}/allergy-status`, { status: 'no_known' }),
};
