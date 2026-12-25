import type {
  BatchSales,
  SaleTrace,
  SlowStock,
  SlowStockQuery,
  StockMovements,
  StockMovementsQuery,
  StockValuationQuery,
  StockValuationResponse,
  CreateDisposalBody,
  Disposal,
  DisposalListResponse,
  DisposalQuery,
  QuarantineStockResponse,
  Alert,
  AlertListResponse,
  AlertQuery,
  ExpiryCalendarResponse,
  ExpiryReportQuery,
  ExpiryReportResponse,
  Batch,
  BatchListResponse,
  BatchQuery,
  BatchStatusChangeBody,
  BranchLocationEntry,
  CreateRecallBody,
  BatchCorrection,
  CreateBatchCorrectionBody,
  Recall,
  RecallListResponse,
  RecallQuery,
  CancelStockTransferRequest,
  CreateStockCountBody,
  RecordStockCountRequest,
  StockCount,
  StockCountLineListResponse,
  StockCountLineQuery,
  StockCountListResponse,
  StockCountQuery,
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
  /** A lot's mistyped batch number or expiry, corrected (#167). */
  correction: (id: string, signal?: AbortSignal) => api.get<BatchCorrection>(`/batch-corrections/${id}`, { signal }),
  correct: (body: CreateBatchCorrectionBody) => api.post<BatchCorrection>('/batch-corrections', body),
  /** Batch trace both ways (#140): forward, the sales that took a batch; backward, where a sale's batches came from. */
  sales: (id: string, signal?: AbortSignal) => api.get<BatchSales>(`/batches/${id}/sales`, { signal }),
  saleTrace: (saleId: string, signal?: AbortSignal) => api.get<SaleTrace>(`/sales/${saleId}/trace`, { signal }),
};

export const disposalsApi = {
  quarantine: (signal?: AbortSignal) => api.get<QuarantineStockResponse>('/quarantine-stock', { signal }),
  list: (query: Partial<DisposalQuery>, signal?: AbortSignal) =>
    api.get<DisposalListResponse>('/disposals', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<Disposal>(`/disposals/${id}`, { signal }),
  create: (body: CreateDisposalBody) => api.post<Disposal>('/disposals', body),
};

export const adjustmentsApi = {
  list: (query: Partial<StockAdjustmentQuery>, signal?: AbortSignal) =>
    api.get<StockAdjustmentListResponse>('/stock-adjustments', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<StockAdjustment>(`/stock-adjustments/${id}`, { signal }),
  create: (body: CreateStockAdjustmentBody) => api.post<StockAdjustment>('/stock-adjustments', body),
};

export const countsApi = {
  list: (query: Partial<StockCountQuery>, signal?: AbortSignal) =>
    api.get<StockCountListResponse>('/stock-counts', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<StockCount>(`/stock-counts/${id}`, { signal }),
  lines: (id: string, { controlled, ...query }: Partial<StockCountLineQuery>, signal?: AbortSignal) =>
    api.get<StockCountLineListResponse>(`/stock-counts/${id}/lines`, {
      query: { ...query, controlled: controlled === undefined ? undefined : String(controlled) },
      signal,
    }),
  create: (body: CreateStockCountBody) => api.post<StockCount>('/stock-counts', body),
  record: (id: string, body: RecordStockCountRequest) => api.put<StockCount>(`/stock-counts/${id}/lines`, body),
  act: (id: string, action: 'submit' | 'post') => api.post<StockCount>(`/stock-counts/${id}/${action}`),
  signOff: (id: string, note: string | null) =>
    api.post<StockCount>(`/stock-counts/${id}/controlled-sign-off`, { note }),
  withReason: (id: string, action: 'reopen' | 'cancel', reason: string) =>
    api.post<StockCount>(`/stock-counts/${id}/${action}`, { reason }),
};

export const expiryApi = {
  report: (query: ExpiryReportQuery, signal?: AbortSignal) =>
    api.get<ExpiryReportResponse>('/expiry', { query, signal }),
  calendar: (months: number, signal?: AbortSignal) =>
    api.get<ExpiryCalendarResponse>('/expiry/calendar', { query: { months }, signal }),
};

export const stockReportsApi = {
  movements: (query: StockMovementsQuery, signal?: AbortSignal) =>
    api.get<StockMovements>('/stock-movements', { query, signal }),
  slowStock: (query: SlowStockQuery, signal?: AbortSignal) => api.get<SlowStock>('/slow-stock', { query, signal }),
};

export const alertsApi = {
  list: (query: Partial<AlertQuery>, signal?: AbortSignal) => api.get<AlertListResponse>('/alerts', { query, signal }),
  acknowledge: (id: string) => api.post<Alert>(`/alerts/${id}/acknowledge`),
};

export const valuationApi = {
  get: (query: Partial<StockValuationQuery>, signal?: AbortSignal) =>
    api.get<StockValuationResponse>('/stock-valuation', { query, signal }),
};
