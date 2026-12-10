import type { CreateSupplierRequest, SupplierImportRequest, SupplierQuery, UpdateSupplierRequest } from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { suppliersApi } from './api.js';

export const supplierKeys = {
  all: ['suppliers'] as const,
  list: (query: Partial<SupplierQuery>) => [...supplierKeys.all, 'list', query] as const,
  one: (id: string) => [...supplierKeys.all, 'one', id] as const,
};

/** `enabled` false: not fetched, for a reader without the permission to list suppliers. */
export const useSuppliers = (query: Partial<SupplierQuery>, enabled = true) =>
  useQuery({
    queryKey: supplierKeys.list(query),
    queryFn: ({ signal }) => suppliersApi.list(query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useSupplier = (id: string | undefined) =>
  useQuery({
    queryKey: supplierKeys.one(id ?? ''),
    queryFn: ({ signal }) => suppliersApi.one(id as string, signal),
    enabled: id !== undefined,
  });

export function useCreateSupplier() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<CreateSupplierRequest> & { name: string }) => suppliersApi.create(body),
    onSuccess: () => client.invalidateQueries({ queryKey: supplierKeys.all }),
  });
}

export function useUpdateSupplier(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateSupplierRequest) => suppliersApi.update(id, body),
    onSuccess: () => client.invalidateQueries({ queryKey: supplierKeys.all }),
  });
}

/** The dry run of a supplier import: writes nothing. */
export const useCheckSupplierImport = () =>
  useMutation({ mutationFn: (body: SupplierImportRequest) => suppliersApi.checkImport(body) });

export function useImportSuppliers() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: SupplierImportRequest) => suppliersApi.import(body),
    onSuccess: () => client.invalidateQueries({ queryKey: supplierKeys.all }),
  });
}
