import type {
  AddBarcodeRequest,
  CreateProductUnitRequest,
  UpdateProductUnitRequest,
  CreateGenericRequest,
  CreateProductRequest,
  CreateReferenceEntryRequest,
  ProductImportRequest,
  ProductQuery,
  ReferenceKind,
  ScheduleProductTaxCategoryRequest,
  UpdateGenericRequest,
  UpdateProductRequest,
  UpdateReferenceEntryRequest,
} from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi } from './api.js';

export const catalogueKeys = {
  all: ['catalogue'] as const,
  reference: (kind: ReferenceKind) => [...catalogueKeys.all, 'reference', kind] as const,
  generics: () => [...catalogueKeys.all, 'generics'] as const,
  products: () => [...catalogueKeys.all, 'products'] as const,
  productList: (query: Partial<ProductQuery>) => [...catalogueKeys.products(), 'list', query] as const,
  product: (id: string) => [...catalogueKeys.products(), 'one', id] as const,
  units: (productId: string) => [...catalogueKeys.products(), 'units', productId] as const,
  taxCategories: (productId: string) => [...catalogueKeys.products(), 'tax-categories', productId] as const,
};

export const useReferenceEntries = (kind: ReferenceKind) =>
  useQuery({
    queryKey: catalogueKeys.reference(kind),
    queryFn: ({ signal }) => catalogueApi.referenceEntries(kind, signal),
  });

export function useCreateReferenceEntry(kind: ReferenceKind) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateReferenceEntryRequest) => catalogueApi.createReferenceEntry(kind, body),
    onSuccess: () => client.invalidateQueries({ queryKey: catalogueKeys.reference(kind) }),
  });
}

export function useUpdateReferenceEntry(kind: ReferenceKind) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateReferenceEntryRequest & { id: string }) =>
      catalogueApi.updateReferenceEntry(kind, id, body),
    onSuccess: () => client.invalidateQueries({ queryKey: catalogueKeys.reference(kind) }),
  });
}

export const useGenerics = () =>
  useQuery({ queryKey: catalogueKeys.generics(), queryFn: ({ signal }) => catalogueApi.generics(signal) });

export function useCreateGeneric() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<CreateGenericRequest> & { innName: string }) => catalogueApi.createGeneric(body),
    onSuccess: () => client.invalidateQueries({ queryKey: catalogueKeys.generics() }),
  });
}

export function useUpdateGeneric() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateGenericRequest & { id: string }) => catalogueApi.updateGeneric(id, body),
    // Products show their generic's name.
    onSuccess: () => client.invalidateQueries({ queryKey: catalogueKeys.all }),
  });
}

/** One page of the product list: shared by the list and by Enter, which reads the same cached answer. */
export const productListQuery = (query: Partial<ProductQuery>) => ({
  queryKey: catalogueKeys.productList(query),
  queryFn: ({ signal }: { signal: AbortSignal }) => catalogueApi.products(query, signal),
});

export const useProducts = (query: Partial<ProductQuery>) =>
  useQuery({ ...productListQuery(query), placeholderData: keepPreviousData });

export const useProduct = (id: string | undefined) =>
  useQuery({
    queryKey: catalogueKeys.product(id ?? ''),
    queryFn: ({ signal }) => catalogueApi.product(id ?? '', signal),
    enabled: id !== undefined,
  });

export function useCreateProduct() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<CreateProductRequest>) => catalogueApi.createProduct(body),
    onSuccess: () => client.invalidateQueries({ queryKey: catalogueKeys.products() }),
  });
}

export function useUpdateProduct(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateProductRequest) => catalogueApi.updateProduct(id, body),
    onSuccess: () => client.invalidateQueries({ queryKey: catalogueKeys.products() }),
  });
}

export const useUnits = (productId: string) =>
  useQuery({
    queryKey: catalogueKeys.units(productId),
    queryFn: ({ signal }) => catalogueApi.units(productId, signal),
  });

/** Every change to a product's units or barcodes: each answers the unit, and the list is read again. */
export function useUnitChanges(productId: string) {
  const client = useQueryClient();
  const onSuccess = () => client.invalidateQueries({ queryKey: catalogueKeys.units(productId) });
  return {
    create: useMutation({
      mutationFn: (body: Partial<CreateProductUnitRequest> & { nameEn: string; factor: number }) =>
        catalogueApi.createUnit(productId, body),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({ unitId, ...body }: UpdateProductUnitRequest & { unitId: string }) =>
        catalogueApi.updateUnit(productId, unitId, body),
      onSuccess,
    }),
    addBarcode: useMutation({
      mutationFn: ({ unitId, body }: { unitId: string; body: AddBarcodeRequest }) =>
        catalogueApi.addBarcode(productId, unitId, body),
      onSuccess,
    }),
    removeBarcode: useMutation({
      mutationFn: ({ unitId, barcodeId }: { unitId: string; barcodeId: string }) =>
        catalogueApi.removeBarcode(productId, unitId, barcodeId),
      onSuccess,
    }),
  };
}

/** The dry run of a product import: writes nothing. */
export const useCheckProductImport = () =>
  useMutation({ mutationFn: (body: ProductImportRequest) => catalogueApi.checkProductImport(body) });

export function useImportProducts() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ProductImportRequest) => catalogueApi.importProducts(body),
    onSuccess: () => client.invalidateQueries({ queryKey: catalogueKeys.all }),
  });
}

/** A product's tax category in force today and its dated changes (#129). */
export const useProductTaxCategories = (productId: string) =>
  useQuery({
    queryKey: catalogueKeys.taxCategories(productId),
    queryFn: ({ signal }) => catalogueApi.taxCategories(productId, signal),
  });

export function useScheduleTaxCategory(productId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ScheduleProductTaxCategoryRequest) => catalogueApi.scheduleTaxCategory(productId, body),
    onSuccess: () => client.invalidateQueries({ queryKey: catalogueKeys.products() }),
  });
}

export function useWithdrawTaxCategory(productId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (changeId: string) => catalogueApi.withdrawTaxCategory(productId, changeId),
    onSuccess: () => client.invalidateQueries({ queryKey: catalogueKeys.products() }),
  });
}
