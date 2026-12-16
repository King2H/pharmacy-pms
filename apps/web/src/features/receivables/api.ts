import type {
  AllocateCustomerPaymentRequest,
  CustomerPayment,
  CustomerPaymentListResponse,
  CustomerPaymentQuery,
  CustomerPaymentReceipt,
  OpenSalesResponse,
  ReceivablesQuery,
  ReceivablesReport,
  RecordCustomerPaymentBody,
  VoidCustomerPaymentRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const receivablesApi = {
  report: (query: Partial<ReceivablesQuery>, signal?: AbortSignal) =>
    api.get<ReceivablesReport>('/receivables', { query, signal }),
  openSales: (customerId: string, signal?: AbortSignal) =>
    api.get<OpenSalesResponse>(`/customers/${customerId}/open-sales`, { signal }),
  list: (query: Partial<CustomerPaymentQuery>, signal?: AbortSignal) =>
    api.get<CustomerPaymentListResponse>('/customer-payments', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<CustomerPayment>(`/customer-payments/${id}`, { signal }),
  receipt: (id: string, signal?: AbortSignal) =>
    api.get<CustomerPaymentReceipt>(`/customer-payments/${id}/receipt`, { signal }),
  record: (body: RecordCustomerPaymentBody) => api.post<CustomerPayment>('/customer-payments', body),
  allocate: (id: string, body: AllocateCustomerPaymentRequest) =>
    api.post<CustomerPayment>(`/customer-payments/${id}/allocations`, body),
  void: (id: string, body: VoidCustomerPaymentRequest) =>
    api.post<CustomerPayment>(`/customer-payments/${id}/void`, body),
};
