import type {
  CreateSupplierReturnBody,
  QuarantineStockResponse,
  SupplierReturn,
  SupplierReturnListResponse,
  SupplierReturnQuery,
  CancelGoodsReceiptRequest,
  CancelPurchaseOrderRequest,
  CreateGoodsReceiptBody,
  GoodsReceipt,
  GoodsReceiptListResponse,
  GoodsReceiptQuery,
  PostGoodsReceiptRequest,
  ProductPurchaseCosts,
  PurchaseHistoryQuery,
  PurchaseSummary,
  PurchaseSummaryQuery,
  PurchaseHistoryResponse,
  CreatePurchaseOrderRequest,
  PurchaseOrder,
  PurchaseOrderListResponse,
  PurchaseOrderQuery,
  ReorderSuggestion,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const purchasingApi = {
  list: (query: Partial<PurchaseOrderQuery>, signal?: AbortSignal) =>
    api.get<PurchaseOrderListResponse>('/purchase-orders', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<PurchaseOrder>(`/purchase-orders/${id}`, { signal }),
  suggestions: () => api.get<ReorderSuggestion[]>('/purchase-orders/suggestions'),
  create: (body: CreatePurchaseOrderRequest) => api.post<PurchaseOrder>('/purchase-orders', body),
  update: (id: string, body: CreatePurchaseOrderRequest) => api.put<PurchaseOrder>(`/purchase-orders/${id}`, body),
  send: (id: string) => api.post<PurchaseOrder>(`/purchase-orders/${id}/send`, {}),
  cancel: (id: string, body: CancelPurchaseOrderRequest) =>
    api.post<PurchaseOrder>(`/purchase-orders/${id}/cancel`, body),
  close: (id: string) => api.post<PurchaseOrder>(`/purchase-orders/${id}/close`, {}),
};

export const receivingApi = {
  list: (query: Partial<GoodsReceiptQuery>, signal?: AbortSignal) =>
    api.get<GoodsReceiptListResponse>('/goods-receipts', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<GoodsReceipt>(`/goods-receipts/${id}`, { signal }),
  create: (body: CreateGoodsReceiptBody) => api.post<GoodsReceipt>('/goods-receipts', body),
  update: (id: string, body: CreateGoodsReceiptBody) => api.put<GoodsReceipt>(`/goods-receipts/${id}`, body),
  post: (id: string, body: PostGoodsReceiptRequest) => api.post<GoodsReceipt>(`/goods-receipts/${id}/post`, body),
  cancel: (id: string, body: CancelGoodsReceiptRequest) => api.post<GoodsReceipt>(`/goods-receipts/${id}/cancel`, body),
};

export const purchaseHistoryApi = {
  list: (query: Partial<PurchaseHistoryQuery>, signal?: AbortSignal) =>
    api.get<PurchaseHistoryResponse>('/purchase-history', { query, signal }),
  productCosts: (productId: string, signal?: AbortSignal) =>
    api.get<ProductPurchaseCosts>(`/products/${productId}/purchase-costs`, { signal }),
  /** A period's purchases by supplier or by product (#140). */
  summary: (query: PurchaseSummaryQuery, signal?: AbortSignal) =>
    api.get<PurchaseSummary>('/purchase-summary', { query, signal }),
};

export const supplierReturnsApi = {
  returnable: (supplierId: string, signal?: AbortSignal) =>
    api.get<QuarantineStockResponse>('/supplier-returns/returnable', { query: { supplierId }, signal }),
  list: (query: Partial<SupplierReturnQuery>, signal?: AbortSignal) =>
    api.get<SupplierReturnListResponse>('/supplier-returns', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<SupplierReturn>(`/supplier-returns/${id}`, { signal }),
  create: (body: CreateSupplierReturnBody) => api.post<SupplierReturn>('/supplier-returns', body),
};
