import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { salesApi, type SaleRequest } from './api.js';

export const salesKeys = {
  all: ['sales'] as const,
  settings: () => [...salesKeys.all, 'settings'] as const,
  product: (id: string) => [...salesKeys.all, 'product', id] as const,
};

export const useCounterSettings = () =>
  useQuery({ queryKey: salesKeys.settings(), queryFn: ({ signal }) => salesApi.settings(signal) });

/** A product at the counter, read fresh each time it is added: price and stock move during the day. */
export const counterProductQuery = (id: string) => ({
  queryKey: salesKeys.product(id),
  queryFn: ({ signal }: { signal?: AbortSignal }) => salesApi.product(id, signal),
  staleTime: 0,
});

/** Completing a sale changes stock and the shift's cash: what the counter shows is read again. */
export function useCompleteSale() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: SaleRequest) => salesApi.complete(body),
    onSuccess: () => client.invalidateQueries({ queryKey: salesKeys.all }),
  });
}
