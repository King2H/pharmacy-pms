import type {
  CreateSupplierRequest,
  Supplier,
  SupplierImportReport,
  SupplierImportRequest,
  SupplierImportResult,
  SupplierListResponse,
  SupplierQuery,
  UpdateSupplierRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const suppliersApi = {
  list: (query: Partial<SupplierQuery>, signal?: AbortSignal) =>
    api.get<SupplierListResponse>('/suppliers', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<Supplier>(`/suppliers/${id}`, { signal }),
  create: (body: Partial<CreateSupplierRequest> & { name: string }) => api.post<Supplier>('/suppliers', body),
  update: (id: string, body: UpdateSupplierRequest) => api.patch<Supplier>(`/suppliers/${id}`, body),
  checkImport: (body: SupplierImportRequest) => api.post<SupplierImportReport>('/imports/suppliers/check', body),
  import: (body: SupplierImportRequest) => api.post<SupplierImportResult>('/imports/suppliers', body),
};
