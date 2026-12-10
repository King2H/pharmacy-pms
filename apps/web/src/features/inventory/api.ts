import type {
  Batch,
  BatchListResponse,
  BatchQuery,
  BatchStatusChangeBody,
  BranchLocationEntry,
  CreateRecallBody,
  Recall,
  RecallListResponse,
  RecallQuery,
  CancelStockTransferRequest,
  CreateStockAdjustmentBody,
  StockAdjustment,
  StockAdjustmentListResponse,
  StockAdjustmentQuery,
  OpeningStock,
  OpeningStockReport,
  OpeningStockRequest,
  SetStockLevelRequest,
  StockLevelResponse,
  SaveStockTransferBody,
  StockOnHand,
  StockTransfer,
  StockTransferListResponse,
  StockTransferQuery,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const inventoryApi = {
  stockLevel: (productId: string, signal?: AbortSignal) =>
    api.get<StockLevelResponse>(`/products/${productId}/stock-level`, { signal }),
  setStockLevel: (productId: string, body: SetStockLevelRequest) =>
    api.put<StockLevelResponse>(`/products/${productId}/stock-level`, body),
  stockOnHand: (productId: string, signal?: AbortSignal) =>
    api.get<StockOnHand>(`/products/${productId}/stock`, { signal }),
  openingStock: (signal?: AbortSignal) => api.get<OpeningStock[]>('/opening-stock', { signal }),
  checkOpeningStock: (body: OpeningStockRequest) => api.post<OpeningStockReport>('/imports/opening-stock/check', body),
  postOpeningStock: (body: OpeningStockRequest) => api.post<OpeningStock>('/imports/opening-stock', body),
  locations: (signal?: AbortSignal) => api.get<BranchLocationEntry[]>('/locations', { signal }),
};

export const transfersApi = {
  list: (query: Partial<StockTransferQuery>, signal?: AbortSignal) =>
    api.get<StockTransferListResponse>('/stock-transfers', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<StockTransfer>(`/stock-transfers/${id}`, { signal }),
  create: (body: SaveStockTransferBody) => api.post<StockTransfer>('/stock-transfers', body),
  update: (id: string, body: SaveStockTransferBody) => api.put<StockTransfer>(`/stock-transfers/${id}`, body),
  post: (id: string) => api.post<StockTransfer>(`/stock-transfers/${id}/post`),
  cancel: (id: string, body: CancelStockTransferRequest) =>
    api.post<StockTransfer>(`/stock-transfers/${id}/cancel`, body),
};

export const batchesApi = {
  list: (query: Partial<BatchQuery>, signal?: AbortSignal) => api.get<BatchListResponse>('/batches', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<Batch>(`/batches/${id}`, { signal }),
  change: (id: string, action: 'block' | 'unblock', body: BatchStatusChangeBody) =>
    api.post<Batch>(`/batches/${id}/${action}`, body),
  recalls: (query: Partial<RecallQuery>, signal?: AbortSignal) =>
    api.get<RecallListResponse>('/recalls', { query, signal }),
  recall: (id: string, signal?: AbortSignal) => api.get<Recall>(`/recalls/${id}`, { signal }),
  createRecall: (body: CreateRecallBody) => api.post<Recall>('/recalls', body),
};

export const adjustmentsApi = {
  list: (query: Partial<StockAdjustmentQuery>, signal?: AbortSignal) =>
    api.get<StockAdjustmentListResponse>('/stock-adjustments', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<StockAdjustment>(`/stock-adjustments/${id}`, { signal }),
  create: (body: CreateStockAdjustmentBody) => api.post<StockAdjustment>('/stock-adjustments', body),
};
