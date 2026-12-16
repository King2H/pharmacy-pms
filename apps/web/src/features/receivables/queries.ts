import type {
  AllocateCustomerPaymentRequest,
  CustomerPaymentQuery,
  ReceivablesQuery,
  RecordCustomerPaymentBody,
  VoidCustomerPaymentRequest,
} from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { customerKeys } from '../customers/index.js';
import { shiftKeys } from '../shifts/index.js';
import { receivablesApi } from './api.js';

/** Payments and what customers owe move together; a payment also changes the customer's credit and the shift. */
export const receivableKeys = {
  all: ['receivables'] as const,
  report: (query: Partial<ReceivablesQuery>) => [...receivableKeys.all, 'report', query] as const,
  openSales: (customerId: string) => [...receivableKeys.all, 'open-sales', customerId] as const,
  list: (query: Partial<CustomerPaymentQuery>) => [...receivableKeys.all, 'list', query] as const,
  one: (id: string) => [...receivableKeys.all, 'one', id] as const,
  receipt: (id: string) => [...receivableKeys.all, 'receipt', id] as const,
};

export const useReceivables = (query: Partial<ReceivablesQuery>) =>
  useQuery({
    queryKey: receivableKeys.report(query),
    queryFn: ({ signal }) => receivablesApi.report(query, signal),
    placeholderData: keepPreviousData,
  });

/** What a customer still owes, sale by sale: counters sell on credit meanwhile, so it is read fresh. */
export const useOpenSales = (customerId: string | null) =>
  useQuery({
    queryKey: receivableKeys.openSales(customerId ?? ''),
    queryFn: ({ signal }) => receivablesApi.openSales(customerId as string, signal),
    enabled: customerId !== null,
    staleTime: 0,
  });

export const useCustomerPayments = (query: Partial<CustomerPaymentQuery>) =>
  useQuery({
    queryKey: receivableKeys.list(query),
    queryFn: ({ signal }) => receivablesApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const useCustomerPayment = (id: string) =>
  useQuery({ queryKey: receivableKeys.one(id), queryFn: ({ signal }) => receivablesApi.one(id, signal) });

export const useCustomerPaymentReceipt = (id: string) =>
  useQuery({ queryKey: receivableKeys.receipt(id), queryFn: ({ signal }) => receivablesApi.receipt(id, signal) });

function useReceivablesMutation<V, R>(mutationFn: (variables: V) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: receivableKeys.all }),
        client.invalidateQueries({ queryKey: customerKeys.all }),
        client.invalidateQueries({ queryKey: shiftKeys.all }),
      ]);
    },
  });
}

export const useRecordCustomerPayment = () =>
  useReceivablesMutation((body: RecordCustomerPaymentBody) => receivablesApi.record(body));
export const useAllocateCustomerPayment = (id: string) =>
  useReceivablesMutation((body: AllocateCustomerPaymentRequest) => receivablesApi.allocate(id, body));
export const useVoidCustomerPayment = (id: string) =>
  useReceivablesMutation((body: VoidCustomerPaymentRequest) => receivablesApi.void(id, body));
