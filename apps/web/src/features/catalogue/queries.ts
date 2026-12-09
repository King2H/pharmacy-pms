import type { CreateReferenceEntryRequest, ReferenceKind, UpdateReferenceEntryRequest } from '@pms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi } from './api.js';

export const catalogueKeys = {
  all: ['catalogue'] as const,
  reference: (kind: ReferenceKind) => [...catalogueKeys.all, 'reference', kind] as const,
};

export const useReferenceEntries = (kind: ReferenceKind) =>
  useQuery({
    queryKey: catalogueKeys.reference(kind),
    queryFn: ({ signal }) => catalogueApi.referenceEntries(kind, signal),
  });

export function useCreateReferenceEntry(kind: ReferenceKind) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateReferenceEntryRequest) => catalogueApi.createReferenceEntry(kind, body),
    onSuccess: () => client.invalidateQueries({ queryKey: catalogueKeys.reference(kind) }),
  });
}

export function useUpdateReferenceEntry(kind: ReferenceKind) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateReferenceEntryRequest & { id: string }) =>
      catalogueApi.updateReferenceEntry(kind, id, body),
    onSuccess: () => client.invalidateQueries({ queryKey: catalogueKeys.reference(kind) }),
  });
}
