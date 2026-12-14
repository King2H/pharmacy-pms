import type { FacilityQuery, PrescriberQuery, UpdateFacilityRequest, UpdatePrescriberRequest } from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { facilitiesApi, prescribersApi, type NewFacility, type NewPrescriber } from './api.js';

export const facilityKeys = {
  all: ['facilities'] as const,
  list: (query: Partial<FacilityQuery>) => [...facilityKeys.all, 'list', query] as const,
  one: (id: string) => [...facilityKeys.all, 'one', id] as const,
};

export const prescriberKeys = {
  all: ['prescribers'] as const,
  list: (query: Partial<PrescriberQuery>) => [...prescriberKeys.all, 'list', query] as const,
  one: (id: string) => [...prescriberKeys.all, 'one', id] as const,
};

export const useFacilities = (query: Partial<FacilityQuery>) =>
  useQuery({
    queryKey: facilityKeys.list(query),
    queryFn: ({ signal }) => facilitiesApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const useFacility = (id: string | undefined) =>
  useQuery({
    queryKey: facilityKeys.one(id ?? ''),
    queryFn: ({ signal }) => facilitiesApi.one(id as string, signal),
    enabled: id !== undefined,
  });

export function useSaveFacility(id: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: NewFacility | UpdateFacilityRequest) =>
      id ? facilitiesApi.update(id, body) : facilitiesApi.create(body as NewFacility),
    // A facility's name shows on its prescribers too.
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: facilityKeys.all }),
        client.invalidateQueries({ queryKey: prescriberKeys.all }),
      ]),
  });
}

export const usePrescribers = (query: Partial<PrescriberQuery>) =>
  useQuery({
    queryKey: prescriberKeys.list(query),
    queryFn: ({ signal }) => prescribersApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const usePrescriber = (id: string | undefined) =>
  useQuery({
    queryKey: prescriberKeys.one(id ?? ''),
    queryFn: ({ signal }) => prescribersApi.one(id as string, signal),
    enabled: id !== undefined,
  });

export function useSavePrescriber(id: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: NewPrescriber | UpdatePrescriberRequest) =>
      id ? prescribersApi.update(id, body) : prescribersApi.create(body as NewPrescriber),
    onSuccess: () => client.invalidateQueries({ queryKey: prescriberKeys.all }),
  });
}
