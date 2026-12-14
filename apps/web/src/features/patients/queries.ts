import type { PatientQuery, UpdatePatientRequest } from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { patientsApi, type NewPatient } from './api.js';

export const patientKeys = {
  all: ['patients'] as const,
  list: (query: Partial<PatientQuery>) => [...patientKeys.all, 'list', query] as const,
  one: (id: string) => [...patientKeys.all, 'one', id] as const,
};

export const usePatients = (query: Partial<PatientQuery>) =>
  useQuery({
    queryKey: patientKeys.list(query),
    queryFn: ({ signal }) => patientsApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const usePatient = (id: string | undefined) =>
  useQuery({
    queryKey: patientKeys.one(id ?? ''),
    queryFn: ({ signal }) => patientsApi.one(id as string, signal),
    enabled: id !== undefined,
  });

export function useCreatePatient() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: NewPatient) => patientsApi.create(body),
    onSuccess: () => client.invalidateQueries({ queryKey: patientKeys.all }),
  });
}

export function useUpdatePatient(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdatePatientRequest) => patientsApi.update(id, body),
    onSuccess: () => client.invalidateQueries({ queryKey: patientKeys.all }),
  });
}
