import type {
  SlowStockQuery,
  StockMovementsQuery,
  StockValuationQuery,
  AlertQuery,
  CreateDisposalBody,
  DisposalQuery,
  ExpiryReportQuery,
  BatchQuery,
  BatchStatusChangeBody,
  CancelStockTransferRequest,
  CreateRecallBody,
  CreateBatchCorrectionBody,
  CreateStockAdjustmentBody,
  CreateStockCountBody,
  RecordStockCountRequest,
  StockCount,
  StockCountLineQuery,
  StockCountQuery,
  RecallQuery,
  StockAdjustmentQuery,
  OpeningStockRequest,
  SaveStockTransferBody,
  SetStockLevelRequest,
  StockTransfer,
  StockTransferQuery,
} from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  valuationApi,
  stockReportsApi,
  adjustmentsApi,
  alertsApi,
  batchesApi,
  countsApi,
  disposalsApi,
  expiryApi,
  inventoryApi,
  transfersApi,
} from './api.js';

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
  correction: (id: string) => [...batchKeys.all, 'correction', id] as const,
  sales: (id: string) => [...batchKeys.all, 'sales', id] as const,
  saleTrace: (saleId: string) => [...batchKeys.all, 'sale-trace', saleId] as const,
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

export const useBatchCorrection = (id: string) =>
  useQuery({ queryKey: batchKeys.correction(id), queryFn: ({ signal }) => batchesApi.correction(id, signal) });

/** A correction moves a lot's stock to another batch: every stock view is refetched. */
export function useCorrectBatch() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateBatchCorrectionBody) => batchesApi.correct(body),
    onSuccess: async (correction) => {
      client.setQueryData(batchKeys.correction(correction.id), correction);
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

/** What waits in Quarantine: what disposals and returns to suppliers take from. */
export const quarantineKeys = { all: [...inventoryKeys.all, 'quarantine'] as const };

export const useQuarantineStock = () =>
  useQuery({ queryKey: quarantineKeys.all, queryFn: ({ signal }) => disposalsApi.quarantine(signal) });

export const disposalKeys = {
  all: [...inventoryKeys.all, 'disposals'] as const,
  list: (query: Partial<DisposalQuery>) => [...disposalKeys.all, 'list', query] as const,
  one: (id: string) => [...disposalKeys.all, 'one', id] as const,
};

export const useDisposals = (query: Partial<DisposalQuery>, enabled = true) =>
  useQuery({
    queryKey: disposalKeys.list(query),
    queryFn: ({ signal }) => disposalsApi.list(query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useDisposal = (id: string) =>
  useQuery({ queryKey: disposalKeys.one(id), queryFn: ({ signal }) => disposalsApi.one(id, signal) });

/** A disposal is posted at once and takes stock out: every stock view is refetched. */
export function useCreateDisposal() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateDisposalBody) => disposalsApi.create(body),
    onSuccess: async (disposal) => {
      client.setQueryData(disposalKeys.one(disposal.id), disposal);
      await client.invalidateQueries({ queryKey: inventoryKeys.all });
    },
  });
}

export const countKeys = {
  all: [...inventoryKeys.all, 'counts'] as const,
  list: (query: Partial<StockCountQuery>) => [...countKeys.all, 'list', query] as const,
  one: (id: string) => [...countKeys.all, 'one', id] as const,
  lines: (id: string, query: Partial<StockCountLineQuery>) => [...countKeys.one(id), 'lines', query] as const,
};

export const useStockCounts = (query: Partial<StockCountQuery>) =>
  useQuery({
    queryKey: countKeys.list(query),
    queryFn: ({ signal }) => countsApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const useStockCount = (id: string) =>
  useQuery({ queryKey: countKeys.one(id), queryFn: ({ signal }) => countsApi.one(id, signal) });

export const useStockCountLines = (id: string, query: Partial<StockCountLineQuery>) =>
  useQuery({
    queryKey: countKeys.lines(id, query),
    queryFn: ({ signal }) => countsApi.lines(id, query, signal),
    placeholderData: keepPreviousData,
  });

export function useCreateStockCount() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateStockCountBody) => countsApi.create(body),
    onSuccess: async (count) => {
      client.setQueryData(countKeys.one(count.id), count);
      await client.invalidateQueries({ queryKey: [...countKeys.all, 'list'] });
    },
  });
}

/**
 * Every change to a count answers the count; its lines and the list are read again. Posting moves stock, so every
 * stock view is refetched then.
 */
export function useChangeStockCount(id: string) {
  const client = useQueryClient();
  const done = async (count: StockCount) => {
    client.setQueryData(countKeys.one(id), count);
    await client.invalidateQueries({ queryKey: count.status === 'posted' ? inventoryKeys.all : countKeys.all });
  };
  return {
    record: useMutation({
      mutationFn: (body: RecordStockCountRequest) => countsApi.record(id, body),
      onSuccess: done,
    }),
    act: useMutation({ mutationFn: (action: 'submit' | 'post') => countsApi.act(id, action), onSuccess: done }),
    withReason: useMutation({
      mutationFn: ({ action, reason }: { action: 'reopen' | 'cancel'; reason: string }) =>
        countsApi.withReason(id, action, reason),
      onSuccess: done,
    }),
    signOff: useMutation({ mutationFn: (note: string | null) => countsApi.signOff(id, note), onSuccess: done }),
  };
}

export const expiryKeys = {
  all: [...inventoryKeys.all, 'expiry'] as const,
  report: (query: ExpiryReportQuery) => [...expiryKeys.all, 'report', query] as const,
  calendar: (months: number) => [...expiryKeys.all, 'calendar', months] as const,
  alerts: (query: Partial<AlertQuery>) => [...inventoryKeys.all, 'alerts', query] as const,
};

export const useExpiryReport = (query: ExpiryReportQuery, enabled = true) =>
  useQuery({
    queryKey: expiryKeys.report(query),
    queryFn: ({ signal }) => expiryApi.report(query, signal),
    enabled,
  });

export const useExpiryCalendar = (months: number) =>
  useQuery({ queryKey: expiryKeys.calendar(months), queryFn: ({ signal }) => expiryApi.calendar(months, signal) });

export const useAlerts = (query: Partial<AlertQuery>, enabled = true) =>
  useQuery({ queryKey: expiryKeys.alerts(query), queryFn: ({ signal }) => alertsApi.list(query, signal), enabled });

export function useAcknowledgeAlert() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => alertsApi.acknowledge(id),
    onSuccess: () => client.invalidateQueries({ queryKey: [...inventoryKeys.all, 'alerts'] }),
  });
}

export const valuationKeys = {
  all: [...inventoryKeys.all, 'valuation'] as const,
  of: (query: Partial<StockValuationQuery>) => [...valuationKeys.all, query] as const,
};

/** What the branch's stock is worth at cost (#69), now or at the close of a past date. */
export const useStockValuation = (query: Partial<StockValuationQuery>) =>
  useQuery({
    queryKey: valuationKeys.of(query),
    queryFn: ({ signal }) => valuationApi.get(query, signal),
    placeholderData: keepPreviousData,
  });

export const stockReportKeys = {
  all: ['stock-reports'] as const,
  movements: (query: StockMovementsQuery) => [...stockReportKeys.all, 'movements', query] as const,
  slowStock: (query: SlowStockQuery) => [...stockReportKeys.all, 'slow', query] as const,
};

export const useStockMovements = (query: StockMovementsQuery | null) =>
  useQuery({
    queryKey: stockReportKeys.movements(query ?? { from: '', to: '', scope: 'branch', productId: '' }),
    queryFn: ({ signal }) => stockReportsApi.movements(query!, signal),
    enabled: query !== null,
    placeholderData: keepPreviousData,
  });

export const useSlowStock = (query: SlowStockQuery | null) =>
  useQuery({
    queryKey: stockReportKeys.slowStock(query ?? { from: '', to: '', scope: 'branch' }),
    queryFn: ({ signal }) => stockReportsApi.slowStock(query!, signal),
    enabled: query !== null,
    placeholderData: keepPreviousData,
  });

/** The sales that took a batch (#140); read fresh, as sales, voids and returns change it. */
export const useBatchSales = (id: string) =>
  useQuery({ queryKey: batchKeys.sales(id), queryFn: ({ signal }) => batchesApi.sales(id, signal) });

/** Where a sale's batches came from (#140). */
export const useSaleTrace = (saleId: string) =>
  useQuery({ queryKey: batchKeys.saleTrace(saleId), queryFn: ({ signal }) => batchesApi.saleTrace(saleId, signal) });
