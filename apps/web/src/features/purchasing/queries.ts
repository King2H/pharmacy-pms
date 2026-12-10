import type {
  CancelGoodsReceiptRequest,
  CancelPurchaseOrderRequest,
  CreateGoodsReceiptBody,
  CreatePurchaseOrderRequest,
  GoodsReceiptQuery,
  PostGoodsReceiptRequest,
  PurchaseHistoryQuery,
  PurchaseOrderQuery,
} from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { purchaseHistoryApi, purchasingApi, receivingApi } from './api.js';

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

export const goodsReceiptKeys = {
  all: ['goods-receipts'] as const,
  list: (query: Partial<GoodsReceiptQuery>) => [...goodsReceiptKeys.all, 'list', query] as const,
  one: (id: string) => [...goodsReceiptKeys.all, 'one', id] as const,
  locations: ['locations'] as const,
};

export const useGoodsReceipts = (query: Partial<GoodsReceiptQuery>) =>
  useQuery({
    queryKey: goodsReceiptKeys.list(query),
    queryFn: ({ signal }) => receivingApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const useGoodsReceipt = (id: string | undefined) =>
  useQuery({
    queryKey: goodsReceiptKeys.one(id ?? ''),
    queryFn: ({ signal }) => receivingApi.one(id as string, signal),
    enabled: id !== undefined,
  });

/** The signed-in branch's stock locations; they rarely change. */
export const useLocations = () =>
  useQuery({
    queryKey: goodsReceiptKeys.locations,
    queryFn: ({ signal }) => receivingApi.locations(signal),
    staleTime: 5 * 60_000,
  });

/**
 * Every change returns the whole receipt: it replaces the cached one; lists are refetched, and so are purchase
 * orders, which posting moves on. A refused post refetches the receipt, whose issues say why.
 */
function useReceiptMutation<V>(
  id: string | undefined,
  mutationFn: (variables: V) => ReturnType<typeof receivingApi.one>,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (receipt) => {
      client.setQueryData(goodsReceiptKeys.one(receipt.id), receipt);
      await Promise.all([
        client.invalidateQueries({ queryKey: [...goodsReceiptKeys.all, 'list'] }),
        client.invalidateQueries({ queryKey: purchaseOrderKeys.all }),
        client.invalidateQueries({ queryKey: purchaseHistoryKeys.all }),
      ]);
    },
    onError: async () => {
      if (id) await client.invalidateQueries({ queryKey: goodsReceiptKeys.one(id) });
    },
  });
}

export const useSaveGoodsReceipt = (id: string | undefined) =>
  useReceiptMutation(id, (body: CreateGoodsReceiptBody) =>
    id ? receivingApi.update(id, body) : receivingApi.create(body),
  );
export const usePostGoodsReceipt = (id: string) =>
  useReceiptMutation(id, (body: PostGoodsReceiptRequest) => receivingApi.post(id, body));
export const useCancelGoodsReceipt = (id: string) =>
  useReceiptMutation(id, (body: CancelGoodsReceiptRequest) => receivingApi.cancel(id, body));

/** What was bought, and costs: posting a receipt adds to both. */
export const purchaseHistoryKeys = {
  all: ['purchase-history'] as const,
  list: (query: Partial<PurchaseHistoryQuery>) => [...purchaseHistoryKeys.all, 'list', query] as const,
  costs: (productId: string) => [...purchaseHistoryKeys.all, 'costs', productId] as const,
};

export const usePurchaseHistory = (query: Partial<PurchaseHistoryQuery>) =>
  useQuery({
    queryKey: purchaseHistoryKeys.list(query),
    queryFn: ({ signal }) => purchaseHistoryApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const useProductPurchaseCosts = (productId: string) =>
  useQuery({
    queryKey: purchaseHistoryKeys.costs(productId),
    queryFn: ({ signal }) => purchaseHistoryApi.productCosts(productId, signal),
  });
