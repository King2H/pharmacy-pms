import type {
  BatchQuery,
  BatchStatusChangeBody,
  CancelStockTransferRequest,
  CreateRecallBody,
  CreateStockAdjustmentBody,
  RecallQuery,
  StockAdjustmentQuery,
  OpeningStockRequest,
  SaveStockTransferBody,
  SetStockLevelRequest,
  StockTransfer,
  StockTransferQuery,
} from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adjustmentsApi, batchesApi, inventoryApi, transfersApi } from './api.js';

export const inventoryKeys = {
  all: ['inventory'] as const,
  stockLevel: (productId: string) => [...inventoryKeys.all, 'stock-level', productId] as const,
  stockOnHand: (productId: string) => [...inventoryKeys.all, 'stock', productId] as const,
  openingStock: () => [...inventoryKeys.all, 'opening-stock'] as const,
};

export const useStockLevel = (productId: string) =>
  useQuery({
    queryKey: inventoryKeys.stockLevel(productId),
    queryFn: ({ signal }) => inventoryApi.stockLevel(productId, signal),
  });

export function useSetStockLevel(productId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: SetStockLevelRequest) => inventoryApi.setStockLevel(productId, body),
    onSuccess: (saved) => client.setQueryData(inventoryKeys.stockLevel(productId), saved),
  });
}

export const useStockOnHand = (productId: string) =>
  useQuery({
    queryKey: inventoryKeys.stockOnHand(productId),
    queryFn: ({ signal }) => inventoryApi.stockOnHand(productId, signal),
  });

export const useOpeningStock = () =>
  useQuery({ queryKey: inventoryKeys.openingStock(), queryFn: ({ signal }) => inventoryApi.openingStock(signal) });

export const useCheckOpeningStock = () =>
  useMutation({ mutationFn: (body: OpeningStockRequest) => inventoryApi.checkOpeningStock(body) });

/** Posting moves stock: every stock view is out of date afterwards. */
export function usePostOpeningStock() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: OpeningStockRequest) => inventoryApi.postOpeningStock(body),
    onSuccess: () => client.invalidateQueries({ queryKey: inventoryKeys.all }),
  });
}

/** The signed-in branch's stock locations; they rarely change. */
export const useLocations = () =>
  useQuery({
    queryKey: ['locations'] as const,
    queryFn: ({ signal }) => inventoryApi.locations(signal),
    staleTime: 5 * 60_000,
  });

export const transferKeys = {
  all: [...inventoryKeys.all, 'transfers'] as const,
  list: (query: Partial<StockTransferQuery>) => [...transferKeys.all, 'list', query] as const,
  one: (id: string) => [...transferKeys.all, 'one', id] as const,
};

export const useStockTransfers = (query: Partial<StockTransferQuery>) =>
  useQuery({
    queryKey: transferKeys.list(query),
    queryFn: ({ signal }) => transfersApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const useStockTransfer = (id: string | undefined) =>
  useQuery({
    queryKey: transferKeys.one(id ?? ''),
    queryFn: ({ signal }) => transfersApi.one(id as string, signal),
    enabled: id !== undefined,
  });

/**
 * Every change returns the whole transfer: it replaces the cached one and lists are refetched. Posting moves
 * stock, so every stock view is refetched too.
 */
function useTransferMutation<V>(mutationFn: (variables: V) => Promise<StockTransfer>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (transfer) => {
      client.setQueryData(transferKeys.one(transfer.id), transfer);
      await client.invalidateQueries({
        queryKey: transfer.status === 'posted' ? inventoryKeys.all : [...transferKeys.all, 'list'],
      });
    },
  });
}

export const useSaveStockTransfer = (id: string | undefined) =>
  useTransferMutation((body: SaveStockTransferBody) =>
    id ? transfersApi.update(id, body) : transfersApi.create(body),
  );
export const usePostStockTransfer = (id: string) => useTransferMutation(() => transfersApi.post(id));
export const useCancelStockTransfer = (id: string) =>
  useTransferMutation((body: CancelStockTransferRequest) => transfersApi.cancel(id, body));

export const batchKeys = {
  all: [...inventoryKeys.all, 'batches'] as const,
  list: (query: Partial<BatchQuery>) => [...batchKeys.all, 'list', query] as const,
  one: (id: string) => [...batchKeys.all, 'one', id] as const,
  recalls: (query: Partial<RecallQuery>) => [...batchKeys.all, 'recalls', query] as const,
  recall: (id: string) => [...batchKeys.all, 'recall', id] as const,
};

export const useBatches = (query: Partial<BatchQuery>, enabled = true) =>
  useQuery({
    queryKey: batchKeys.list(query),
    queryFn: ({ signal }) => batchesApi.list(query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useBatch = (id: string) =>
  useQuery({ queryKey: batchKeys.one(id), queryFn: ({ signal }) => batchesApi.one(id, signal) });

/** A batch's status decides what can be sold and moved: every stock view is refetched. */
export function useChangeBatchStatus(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ action, body }: { action: 'block' | 'unblock'; body: BatchStatusChangeBody }) =>
      batchesApi.change(id, action, body),
    onSuccess: async (batch) => {
      client.setQueryData(batchKeys.one(batch.id), batch);
      await client.invalidateQueries({ queryKey: inventoryKeys.all });
    },
  });
}

export const useRecalls = (query: Partial<RecallQuery>) =>
  useQuery({
    queryKey: batchKeys.recalls(query),
    queryFn: ({ signal }) => batchesApi.recalls(query, signal),
    placeholderData: keepPreviousData,
  });

export const useRecall = (id: string) =>
  useQuery({ queryKey: batchKeys.recall(id), queryFn: ({ signal }) => batchesApi.recall(id, signal) });

/** A recall moves stock to Quarantine: every stock view is refetched. */
export function useCreateRecall() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateRecallBody) => batchesApi.createRecall(body),
    onSuccess: async (recall) => {
      client.setQueryData(batchKeys.recall(recall.id), recall);
      await client.invalidateQueries({ queryKey: inventoryKeys.all });
    },
  });
}

export const adjustmentKeys = {
  all: [...inventoryKeys.all, 'adjustments'] as const,
  list: (query: Partial<StockAdjustmentQuery>) => [...adjustmentKeys.all, 'list', query] as const,
  one: (id: string) => [...adjustmentKeys.all, 'one', id] as const,
};

export const useStockAdjustments = (query: Partial<StockAdjustmentQuery>) =>
  useQuery({
    queryKey: adjustmentKeys.list(query),
    queryFn: ({ signal }) => adjustmentsApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const useStockAdjustment = (id: string) =>
  useQuery({ queryKey: adjustmentKeys.one(id), queryFn: ({ signal }) => adjustmentsApi.one(id, signal) });

/** An adjustment is posted at once and moves stock: every stock view is refetched. */
export function useCreateStockAdjustment() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateStockAdjustmentBody) => adjustmentsApi.create(body),
    onSuccess: async (adjustment) => {
      client.setQueryData(adjustmentKeys.one(adjustment.id), adjustment);
      await client.invalidateQueries({ queryKey: inventoryKeys.all });
    },
  });
}
