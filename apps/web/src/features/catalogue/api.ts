import type {
  CreateGenericRequest,
  CreateProductRequest,
  CreateReferenceEntryRequest,
  Generic,
  Product,
  ProductListResponse,
  ProductQuery,
  ReferenceEntry,
  ReferenceKind,
  UpdateGenericRequest,
  UpdateProductRequest,
  UpdateReferenceEntryRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const catalogueApi = {
  referenceEntries: (kind: ReferenceKind, signal?: AbortSignal) =>
    api.get<ReferenceEntry[]>(`/reference/${kind}`, { signal }),
  createReferenceEntry: (kind: ReferenceKind, body: CreateReferenceEntryRequest) =>
    api.post<ReferenceEntry>(`/reference/${kind}`, body),
  updateReferenceEntry: (kind: ReferenceKind, id: string, body: UpdateReferenceEntryRequest) =>
    api.patch<ReferenceEntry>(`/reference/${kind}/${id}`, body),

  generics: (signal?: AbortSignal) => api.get<Generic[]>('/generics', { signal }),
  createGeneric: (body: Partial<CreateGenericRequest> & { innName: string }) => api.post<Generic>('/generics', body),
  updateGeneric: (id: string, body: UpdateGenericRequest) => api.patch<Generic>(`/generics/${id}`, body),

  products: (query: Partial<ProductQuery>, signal?: AbortSignal) =>
    api.get<ProductListResponse>('/products', { query, signal }),
  product: (id: string, signal?: AbortSignal) => api.get<Product>(`/products/${id}`, { signal }),
  createProduct: (body: Partial<CreateProductRequest>) => api.post<Product>('/products', body),
  updateProduct: (id: string, body: UpdateProductRequest) => api.patch<Product>(`/products/${id}`, body),
};
