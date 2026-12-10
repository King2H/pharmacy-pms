import type {
  CancelPurchaseOrderRequest,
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
