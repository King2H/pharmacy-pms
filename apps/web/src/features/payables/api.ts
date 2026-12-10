import type {
  CreateSupplierCreditNoteBody,
  CreateSupplierPaymentBody,
  PayablesQuery,
  PayablesResponse,
  SupplierCreditNote,
  SupplierInvoice,
  SupplierInvoiceListResponse,
  SupplierInvoiceQuery,
  SupplierPayment,
  SupplierPaymentListResponse,
  SupplierPaymentQuery,
  VoidPayableDocumentRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const payablesApi = {
  ageing: (query: PayablesQuery, signal?: AbortSignal) => api.get<PayablesResponse>('/payables', { query, signal }),
  invoices: (query: Partial<SupplierInvoiceQuery>, signal?: AbortSignal) =>
    api.get<SupplierInvoiceListResponse>('/supplier-invoices', { query, signal }),
  invoice: (id: string, signal?: AbortSignal) => api.get<SupplierInvoice>(`/supplier-invoices/${id}`, { signal }),
  payments: (query: Partial<SupplierPaymentQuery>, signal?: AbortSignal) =>
    api.get<SupplierPaymentListResponse>('/supplier-payments', { query, signal }),
  payment: (id: string, signal?: AbortSignal) => api.get<SupplierPayment>(`/supplier-payments/${id}`, { signal }),
  pay: (body: CreateSupplierPaymentBody) => api.post<SupplierPayment>('/supplier-payments', body),
  voidPayment: (id: string, body: VoidPayableDocumentRequest) =>
    api.post<SupplierPayment>(`/supplier-payments/${id}/void`, body),
  credit: (body: CreateSupplierCreditNoteBody) => api.post<SupplierCreditNote>('/supplier-credit-notes', body),
  voidCreditNote: (id: string, body: VoidPayableDocumentRequest) =>
    api.post<SupplierCreditNote>(`/supplier-credit-notes/${id}/void`, body),
};
