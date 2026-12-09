import type { SetStockLevelRequest } from '@pms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { inventoryApi } from './api.js';

export const inventoryKeys = {
  all: ['inventory'] as const,
  stockLevel: (productId: string) => [...inventoryKeys.all, 'stock-level', productId] as const,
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
