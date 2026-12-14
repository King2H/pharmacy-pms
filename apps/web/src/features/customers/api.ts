import type {
  CreateCustomerRequest,
  Customer,
  CustomerCredit,
  CustomerListResponse,
  CustomerQuery,
  CustomerStatement,
  CustomerStatementQuery,
  UpdateCustomerRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export type NewCustomer = Partial<CreateCustomerRequest> & { name: string };

export const customersApi = {
  list: (query: Partial<CustomerQuery>, signal?: AbortSignal) =>
    api.get<CustomerListResponse>('/customers', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<Customer>(`/customers/${id}`, { signal }),
  create: (body: NewCustomer) => api.post<Customer>('/customers', body),
  update: (id: string, body: UpdateCustomerRequest) => api.patch<Customer>(`/customers/${id}`, body),
  credit: (id: string, signal?: AbortSignal) => api.get<CustomerCredit>(`/customers/${id}/credit`, { signal }),
  statement: (id: string, query: CustomerStatementQuery, signal?: AbortSignal) =>
    api.get<CustomerStatement>(`/customers/${id}/statement`, { query, signal }),
};
