import type { CustomerQuery, UpdateCustomerRequest } from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { customersApi, type NewCustomer } from './api.js';

export const customerKeys = {
  all: ['customers'] as const,
  list: (query: Partial<CustomerQuery>) => [...customerKeys.all, 'list', query] as const,
  one: (id: string) => [...customerKeys.all, 'one', id] as const,
};

export const useCustomers = (query: Partial<CustomerQuery>) =>
  useQuery({
    queryKey: customerKeys.list(query),
    queryFn: ({ signal }) => customersApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const useCustomer = (id: string | undefined) =>
  useQuery({
    queryKey: customerKeys.one(id ?? ''),
    queryFn: ({ signal }) => customersApi.one(id as string, signal),
    enabled: id !== undefined,
  });

export function useCreateCustomer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: NewCustomer) => customersApi.create(body),
    onSuccess: () => client.invalidateQueries({ queryKey: customerKeys.all }),
  });
}

export function useUpdateCustomer(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateCustomerRequest) => customersApi.update(id, body),
    onSuccess: () => client.invalidateQueries({ queryKey: customerKeys.all }),
  });
}
