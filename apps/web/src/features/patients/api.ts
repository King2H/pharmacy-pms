import type {
  CreatePatientRequest,
  Patient,
  PatientListResponse,
  PatientQuery,
  UpdatePatientRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export type NewPatient = Partial<CreatePatientRequest> & Pick<CreatePatientRequest, 'fullName' | 'sex'>;

export const patientsApi = {
  list: (query: Partial<PatientQuery>, signal?: AbortSignal) =>
    api.get<PatientListResponse>('/patients', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<Patient>(`/patients/${id}`, { signal }),
  create: (body: NewPatient) => api.post<Patient>('/patients', body),
  update: (id: string, body: UpdatePatientRequest) => api.patch<Patient>(`/patients/${id}`, body),
};
