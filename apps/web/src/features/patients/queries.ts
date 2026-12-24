import type { PatientQuery, UpdatePatientRequest } from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { patientsApi, type NewAllergy, type NewPatient } from './api.js';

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

/** Allergy changes show wherever the patient is shown: their page, prescriptions and the counter. */
function useAllergyChange<T>(change: (input: T) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({ mutationFn: change, onSuccess: () => client.invalidateQueries() });
}

export const useAddAllergy = (id: string) => useAllergyChange((body: NewAllergy) => patientsApi.addAllergy(id, body));

export const useRemoveAllergy = (id: string) =>
  useAllergyChange(({ allergyId, reason }: { allergyId: string; reason: string }) =>
    patientsApi.removeAllergy(id, allergyId, reason),
  );

export const useConfirmNoKnownAllergies = (id: string) =>
  useAllergyChange(() => patientsApi.confirmNoKnownAllergies(id));
