import type { ControlledRegisterQuery, DispensingHistoryQuery, PrescriptionRegisterQuery } from '@pms/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { registersApi } from './api.js';

export const registerKeys = {
  all: ['registers'] as const,
  controlled: (query: Partial<ControlledRegisterQuery>) => [...registerKeys.all, 'controlled', query] as const,
  prescriptions: (query: Partial<PrescriptionRegisterQuery>) => [...registerKeys.all, 'prescriptions', query] as const,
  history: (patientId: string, query: Partial<DispensingHistoryQuery>) =>
    [...registerKeys.all, 'history', patientId, query] as const,
};

export const useControlledRegister = (query: Partial<ControlledRegisterQuery>) =>
  useQuery({
    queryKey: registerKeys.controlled(query),
    queryFn: ({ signal }) => registersApi.controlled(query, signal),
    placeholderData: keepPreviousData,
  });

export const usePrescriptionRegister = (query: Partial<PrescriptionRegisterQuery>) =>
  useQuery({
    queryKey: registerKeys.prescriptions(query),
    queryFn: ({ signal }) => registersApi.prescriptions(query, signal),
    placeholderData: keepPreviousData,
  });

export const useDispensingHistory = (patientId: string, query: Partial<DispensingHistoryQuery>) =>
  useQuery({
    queryKey: registerKeys.history(patientId, query),
    queryFn: ({ signal }) => registersApi.history(patientId, query, signal),
    placeholderData: keepPreviousData,
  });
