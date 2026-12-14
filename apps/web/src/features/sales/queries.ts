import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReceiptPrintRequest } from '@pms/shared';
import { salesApi, type SaleRequest } from './api.js';

export const salesKeys = {
  all: ['sales'] as const,
  settings: () => [...salesKeys.all, 'settings'] as const,
  product: (id: string) => [...salesKeys.all, 'product', id] as const,
  receipt: (id: string) => [...salesKeys.all, 'receipt', id] as const,
  held: () => [...salesKeys.all, 'held'] as const,
  heldFound: (search: string) => [...salesKeys.held(), search.trim()] as const,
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

export const useReceipt = (id: string) =>
  useQuery({ queryKey: salesKeys.receipt(id), queryFn: ({ signal }) => salesApi.receipt(id, signal) });

/** A print is recorded before the browser prints it: the answer says whether it is a COPY. */
export function usePrintReceipt(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ReceiptPrintRequest) => salesApi.printReceipt(id, body),
    onSuccess: () => client.invalidateQueries({ queryKey: salesKeys.receipt(id) }),
  });
}

/** The branch's held sales (#91), found by search; others hold and recall them too, so they are read fresh. */
export const useHeldSales = (search: string) =>
  useQuery({
    queryKey: salesKeys.heldFound(search),
    queryFn: ({ signal }) => salesApi.held(search, signal),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });

/** Holding, recalling and removing held sales change the list. */
function useHeldChange<T, R>(mutationFn: (input: T) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => client.invalidateQueries({ queryKey: salesKeys.held() }),
  });
}

export const useHoldSale = () => useHeldChange(salesApi.hold);
export const useRecallSale = () => useHeldChange(salesApi.recall);
export const useDiscardHeldSale = () => useHeldChange(salesApi.discard);
export const useRemoveStaleHeldSales = () => useHeldChange((_: void) => salesApi.removeStale());
