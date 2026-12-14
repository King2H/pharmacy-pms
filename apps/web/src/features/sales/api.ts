import type {
  CompleteSaleRequest,
  CounterProduct,
  CounterSettings,
  Discount,
  Receipt,
  ReceiptPrint,
  ReceiptPrintRequest,
  Sale,
  SalePaymentRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

/** A sale as the counter sends it: payments may leave out what the schema fills in. */
export type SaleRequest = Omit<CompleteSaleRequest, 'payments' | 'lines'> & {
  lines: { unitId: string; quantity: number; discount?: Discount }[];
  payments: SalePaymentRequest[];
};

export const salesApi = {
  settings: (signal?: AbortSignal) => api.get<CounterSettings>('/counter/settings', { signal }),
  product: (id: string, signal?: AbortSignal) => api.get<CounterProduct>(`/counter/products/${id}`, { signal }),
  complete: (body: SaleRequest) => api.post<Sale>('/sales', body),
  receipt: (id: string, signal?: AbortSignal) => api.get<Receipt>(`/sales/${id}/receipt`, { signal }),
  printReceipt: (id: string, body: ReceiptPrintRequest) => api.post<ReceiptPrint>(`/sales/${id}/receipt/prints`, body),
};
