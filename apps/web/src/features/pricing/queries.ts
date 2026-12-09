import type { SetMarkupCapRequest, SetPriceRequest } from '@pms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { pricingApi } from './api.js';

export const pricingKeys = {
  all: ['pricing'] as const,
  prices: (productId: string) => [...pricingKeys.all, 'prices', productId] as const,
  markupCaps: () => [...pricingKeys.all, 'markup-caps'] as const,
};

export const usePrices = (productId: string) =>
  useQuery({ queryKey: pricingKeys.prices(productId), queryFn: ({ signal }) => pricingApi.prices(productId, signal) });

export function usePriceChanges(productId: string) {
  const client = useQueryClient();
  const onSuccess = () => client.invalidateQueries({ queryKey: pricingKeys.prices(productId) });
  return {
    set: useMutation({
      mutationFn: ({ unitId, body }: { unitId: string; body: SetPriceRequest }) =>
        pricingApi.setPrice(productId, unitId, body),
      onSuccess,
    }),
    cancel: useMutation({ mutationFn: (priceId: string) => pricingApi.cancelPrice(productId, priceId), onSuccess }),
  };
}

export const useMarkupCaps = () =>
  useQuery({ queryKey: pricingKeys.markupCaps(), queryFn: ({ signal }) => pricingApi.markupCaps(signal) });

export function useSetMarkupCap() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ categoryId, body }: { categoryId: string; body: SetMarkupCapRequest }) =>
      pricingApi.setMarkupCap(categoryId, body),
    // A cap shows on every product page of its category.
    onSuccess: () => client.invalidateQueries({ queryKey: pricingKeys.all }),
  });
}
