import type { OpeningStockRequest, SetStockLevelRequest } from '@pms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { inventoryApi } from './api.js';

export const inventoryKeys = {
  all: ['inventory'] as const,
  stockLevel: (productId: string) => [...inventoryKeys.all, 'stock-level', productId] as const,
  stockOnHand: (productId: string) => [...inventoryKeys.all, 'stock', productId] as const,
  openingStock: () => [...inventoryKeys.all, 'opening-stock'] as const,
};

export const useStockLevel = (productId: string) =>
  useQuery({
    queryKey: inventoryKeys.stockLevel(productId),
    queryFn: ({ signal }) => inventoryApi.stockLevel(productId, signal),
  });

export function useSetStockLevel(productId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: SetStockLevelRequest) => inventoryApi.setStockLevel(productId, body),
    onSuccess: (saved) => client.setQueryData(inventoryKeys.stockLevel(productId), saved),
  });
}

export const useStockOnHand = (productId: string) =>
  useQuery({
    queryKey: inventoryKeys.stockOnHand(productId),
    queryFn: ({ signal }) => inventoryApi.stockOnHand(productId, signal),
  });

export const useOpeningStock = () =>
  useQuery({ queryKey: inventoryKeys.openingStock(), queryFn: ({ signal }) => inventoryApi.openingStock(signal) });

export const useCheckOpeningStock = () =>
  useMutation({ mutationFn: (body: OpeningStockRequest) => inventoryApi.checkOpeningStock(body) });

/** Posting moves stock: every stock view is out of date afterwards. */
export function usePostOpeningStock() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: OpeningStockRequest) => inventoryApi.postOpeningStock(body),
    onSuccess: () => client.invalidateQueries({ queryKey: inventoryKeys.all }),
  });
}
