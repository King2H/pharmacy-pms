import type { PaymentMethodQuery, UpdatePaymentMethodRequest } from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { financeApi, type NewPaymentMethod } from './api.js';

export const financeKeys = {
  all: ['finance'] as const,
  paymentMethods: (query: Partial<PaymentMethodQuery>) => [...financeKeys.all, 'payment-methods', query] as const,
};

export const usePaymentMethods = (query: Partial<PaymentMethodQuery>) =>
  useQuery({
    queryKey: financeKeys.paymentMethods(query),
    queryFn: ({ signal }) => financeApi.paymentMethods(query, signal),
    placeholderData: keepPreviousData,
  });

export function useCreatePaymentMethod() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: NewPaymentMethod) => financeApi.createPaymentMethod(body),
    onSuccess: () => client.invalidateQueries({ queryKey: financeKeys.all }),
  });
}

export function useUpdatePaymentMethod() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdatePaymentMethodRequest }) =>
      financeApi.updatePaymentMethod(id, body),
    onSuccess: () => client.invalidateQueries({ queryKey: financeKeys.all }),
  });
}
