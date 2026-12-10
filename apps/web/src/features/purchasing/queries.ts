import type { CancelPurchaseOrderRequest, CreatePurchaseOrderRequest, PurchaseOrderQuery } from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { purchasingApi } from './api.js';

export const purchaseOrderKeys = {
  all: ['purchase-orders'] as const,
  list: (query: Partial<PurchaseOrderQuery>) => [...purchaseOrderKeys.all, 'list', query] as const,
  one: (id: string) => [...purchaseOrderKeys.all, 'one', id] as const,
};

export const usePurchaseOrders = (query: Partial<PurchaseOrderQuery>) =>
  useQuery({
    queryKey: purchaseOrderKeys.list(query),
    queryFn: ({ signal }) => purchasingApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const usePurchaseOrder = (id: string | undefined) =>
  useQuery({
    queryKey: purchaseOrderKeys.one(id ?? ''),
    queryFn: ({ signal }) => purchasingApi.one(id as string, signal),
    enabled: id !== undefined,
  });

/** Suggestions are fetched when asked for, never cached: stock and orders move. */
export const useReorderSuggestions = () => useMutation({ mutationFn: () => purchasingApi.suggestions() });

/** Every change returns the whole order: it replaces the cached one, and lists are refetched. */
function useOrderMutation<V>(mutationFn: (variables: V) => ReturnType<typeof purchasingApi.one>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (order) => {
      client.setQueryData(purchaseOrderKeys.one(order.id), order);
      await client.invalidateQueries({ queryKey: [...purchaseOrderKeys.all, 'list'] });
    },
  });
}

export const useSavePurchaseOrder = (id: string | undefined) =>
  useOrderMutation((body: CreatePurchaseOrderRequest) =>
    id ? purchasingApi.update(id, body) : purchasingApi.create(body),
  );

export const useSendPurchaseOrder = (id: string) => useOrderMutation(() => purchasingApi.send(id));
export const useCancelPurchaseOrder = (id: string) =>
  useOrderMutation((body: CancelPurchaseOrderRequest) => purchasingApi.cancel(id, body));
export const useClosePurchaseOrder = (id: string) => useOrderMutation(() => purchasingApi.close(id));
