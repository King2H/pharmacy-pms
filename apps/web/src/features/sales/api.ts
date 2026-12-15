import type {
  CloseDayRequest,
  CompleteSaleRequest,
  CounterProduct,
  CounterSettings,
  DayReport,
  Discount,
  HeldSale,
  HeldSaleList,
  HoldSaleRequest,
  Receipt,
  ReceiptPrint,
  ReceiptPrintRequest,
  Sale,
  SalePaymentRequest,
  SaleReturn,
  SaleReturnRequest,
  StaleHeldSalesRemoved,
  VoidSaleRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

/** A sale as the counter sends it: payments may leave out what the schema fills in. */
export type SaleRequest = Omit<CompleteSaleRequest, 'payments' | 'lines' | 'customerId' | 'prescriptionId'> & {
  customerId?: string | null;
  prescriptionId?: string | null;
  lines: { unitId: string; quantity: number; discount?: Discount; prescriptionItemId?: string }[];
  payments: SalePaymentRequest[];
};

export const salesApi = {
  settings: (signal?: AbortSignal) => api.get<CounterSettings>('/counter/settings', { signal }),
  product: (id: string, signal?: AbortSignal) => api.get<CounterProduct>(`/counter/products/${id}`, { signal }),
  complete: (body: SaleRequest) => api.post<Sale>('/sales', body),
  receipt: (id: string, signal?: AbortSignal) => api.get<Receipt>(`/sales/${id}/receipt`, { signal }),
  printReceipt: (id: string, body: ReceiptPrintRequest) => api.post<ReceiptPrint>(`/sales/${id}/receipt/prints`, body),
  hold: (body: HoldSaleRequest) => api.post<HeldSale>('/held-sales', body),
  held: (search: string, signal?: AbortSignal) =>
    api.get<HeldSaleList>('/held-sales', { query: { search: search.trim() || undefined }, signal }),
  recall: (id: string) => api.post<HeldSale>(`/held-sales/${id}/recall`, {}),
  discard: (id: string) => api.delete<void>(`/held-sales/${id}`),
  removeStale: () => api.post<StaleHeldSalesRemoved>('/held-sales/remove-stale', {}),
  byNumber: (number: string, signal?: AbortSignal) =>
    api.get<Sale>(`/sales/by-number/${encodeURIComponent(number)}`, { signal }),
  void: (id: string, body: VoidSaleRequest) => api.post<Sale>(`/sales/${id}/void`, body),
  return: (body: SaleReturnRequest) => api.post<SaleReturn>('/sale-returns', body),
  day: (date: string | null, signal?: AbortSignal) =>
    api.get<DayReport>('/day-close', { query: { date: date ?? undefined }, signal }),
  closeDay: (body: CloseDayRequest) => api.post<DayReport>('/day-close', body),
};
