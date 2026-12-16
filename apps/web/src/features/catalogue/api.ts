import type {
  AddBarcodeRequest,
  CreateProductUnitRequest,
  ProductUnit,
  UpdateProductUnitRequest,
  CreateGenericRequest,
  CreateProductRequest,
  CreateReferenceEntryRequest,
  Generic,
  PickListQuery,
  Product,
  ProductImportReport,
  ProductImportRequest,
  ProductImportResult,
  ProductListResponse,
  ProductTaxCategories,
  ScheduleProductTaxCategoryRequest,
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
  /** The entries a picker offers for the words typed (#96). */
  findReferenceEntries: (kind: ReferenceKind, query: Partial<PickListQuery>, signal?: AbortSignal) =>
    api.get<ReferenceEntry[]>(`/reference/${kind}`, { query: { ...query, search: query.search || undefined }, signal }),
  referenceEntry: (kind: ReferenceKind, id: string, signal?: AbortSignal) =>
    api.get<ReferenceEntry>(`/reference/${kind}/${id}`, { signal }),
  createReferenceEntry: (kind: ReferenceKind, body: CreateReferenceEntryRequest) =>
    api.post<ReferenceEntry>(`/reference/${kind}`, body),
  updateReferenceEntry: (kind: ReferenceKind, id: string, body: UpdateReferenceEntryRequest) =>
    api.patch<ReferenceEntry>(`/reference/${kind}/${id}`, body),

  checkProductImport: (body: ProductImportRequest) => api.post<ProductImportReport>('/imports/products/check', body),
  importProducts: (body: ProductImportRequest) => api.post<ProductImportResult>('/imports/products', body),

  generics: (signal?: AbortSignal) => api.get<Generic[]>('/generics', { signal }),
  findGenerics: (query: Partial<PickListQuery>, signal?: AbortSignal) =>
    api.get<Generic[]>('/generics', { query: { ...query, search: query.search || undefined }, signal }),
  createGeneric: (body: Partial<CreateGenericRequest> & { innName: string }) => api.post<Generic>('/generics', body),
  updateGeneric: (id: string, body: UpdateGenericRequest) => api.patch<Generic>(`/generics/${id}`, body),

  products: (query: Partial<ProductQuery>, signal?: AbortSignal) =>
    api.get<ProductListResponse>('/products', { query, signal }),
  product: (id: string, signal?: AbortSignal) => api.get<Product>(`/products/${id}`, { signal }),
  createProduct: (body: Partial<CreateProductRequest>) => api.post<Product>('/products', body),
  updateProduct: (id: string, body: UpdateProductRequest) => api.patch<Product>(`/products/${id}`, body),

  taxCategories: (productId: string, signal?: AbortSignal) =>
    api.get<ProductTaxCategories>(`/products/${productId}/tax-categories`, { signal }),
  scheduleTaxCategory: (productId: string, body: ScheduleProductTaxCategoryRequest) =>
    api.post<ProductTaxCategories>(`/products/${productId}/tax-categories`, body),
  withdrawTaxCategory: (productId: string, changeId: string) =>
    api.delete<ProductTaxCategories>(`/products/${productId}/tax-categories/${changeId}`),

  units: (productId: string, signal?: AbortSignal) =>
    api.get<ProductUnit[]>(`/products/${productId}/units`, { signal }),
  createUnit: (productId: string, body: Partial<CreateProductUnitRequest> & { nameEn: string; factor: number }) =>
    api.post<ProductUnit>(`/products/${productId}/units`, body),
  updateUnit: (productId: string, unitId: string, body: UpdateProductUnitRequest) =>
    api.patch<ProductUnit>(`/products/${productId}/units/${unitId}`, body),
  addBarcode: (productId: string, unitId: string, body: AddBarcodeRequest) =>
    api.post<ProductUnit>(`/products/${productId}/units/${unitId}/barcodes`, body),
  removeBarcode: (productId: string, unitId: string, barcodeId: string) =>
    api.delete<ProductUnit>(`/products/${productId}/units/${unitId}/barcodes/${barcodeId}`),
};
