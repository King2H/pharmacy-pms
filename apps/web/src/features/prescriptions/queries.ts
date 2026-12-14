import type { CancelPrescriptionRequest, PrescriptionQuery, PrescriptionRequestInput } from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { prescriptionsApi } from './api.js';

export const prescriptionKeys = {
  all: ['prescriptions'] as const,
  list: (query: Partial<PrescriptionQuery>) => [...prescriptionKeys.all, 'list', query] as const,
  one: (id: string) => [...prescriptionKeys.all, 'one', id] as const,
};

export const usePrescriptions = (query: Partial<PrescriptionQuery>) =>
  useQuery({
    queryKey: prescriptionKeys.list(query),
    queryFn: ({ signal }) => prescriptionsApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const usePrescription = (id: string | undefined) =>
  useQuery({
    queryKey: prescriptionKeys.one(id ?? ''),
    queryFn: ({ signal }) => prescriptionsApi.one(id as string, signal),
    enabled: id !== undefined,
  });

/** Every change answers with the whole prescription: it replaces the cached one, and the register is refetched. */
function useChange<T>(change: (body: T) => ReturnType<typeof prescriptionsApi.one>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: async (prescription) => {
      client.setQueryData(prescriptionKeys.one(prescription.id), prescription);
      await client.invalidateQueries({ queryKey: [...prescriptionKeys.all, 'list'] });
    },
  });
}

export const useSavePrescription = (id: string | undefined) =>
  useChange((body: PrescriptionRequestInput) =>
    id ? prescriptionsApi.update(id, body) : prescriptionsApi.create(body),
  );

export const useCancelPrescription = (id: string) =>
  useChange((body: CancelPrescriptionRequest) => prescriptionsApi.cancel(id, body));

export function useAttachFile(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => prescriptionsApi.attach(id, file),
    onSuccess: () => client.invalidateQueries({ queryKey: prescriptionKeys.one(id) }),
  });
}
