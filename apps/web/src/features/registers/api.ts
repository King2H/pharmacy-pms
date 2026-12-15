import type {
  ControlledRegister,
  ControlledRegisterQuery,
  DispensingHistoryQuery,
  PrescriptionRegister,
  PrescriptionRegisterQuery,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const registersApi = {
  controlled: (query: Partial<ControlledRegisterQuery>, signal?: AbortSignal) =>
    api.get<ControlledRegister>('/controlled-register', { query, signal }),
  prescriptions: (query: Partial<PrescriptionRegisterQuery>, signal?: AbortSignal) =>
    api.get<PrescriptionRegister>('/prescription-register', { query, signal }),
  history: (patientId: string, query: Partial<DispensingHistoryQuery>, signal?: AbortSignal) =>
    api.get<PrescriptionRegister>(`/patients/${patientId}/dispensing`, { query, signal }),
};
