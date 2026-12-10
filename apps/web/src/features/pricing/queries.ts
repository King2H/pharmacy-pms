import type { KeepPricesRequest, SetMarkupCapRequest, SetPriceRequest } from '@pms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { pricingApi } from './api.js';

export const pricingKeys = {
  all: ['pricing'] as const,
  prices: (productId: string) => [...pricingKeys.all, 'prices', productId] as const,
  markupCaps: () => [...pricingKeys.all, 'markup-caps'] as const,
  cost: (productId: string) => [...pricingKeys.all, 'cost', productId] as const,
  reviews: () => [...pricingKeys.all, 'reviews'] as const,
};

export const usePrices = (productId: string) =>
  useQuery({ queryKey: pricingKeys.prices(productId), queryFn: ({ signal }) => pricingApi.prices(productId, signal) });

export function usePriceChanges(productId: string) {
  const client = useQueryClient();
  // A new price can settle a price review.
  const onSuccess = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: pricingKeys.prices(productId) }),
      client.invalidateQueries({ queryKey: pricingKeys.reviews() }),
    ]);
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

/** The cost prices are compared with; only fetched for a reader who may see costs. */
export const useProductCost = (productId: string, enabled: boolean) =>
  useQuery({
    queryKey: pricingKeys.cost(productId),
    queryFn: ({ signal }) => pricingApi.cost(productId, signal),
    enabled,
  });

export const usePriceReviews = () =>
  useQuery({ queryKey: pricingKeys.reviews(), queryFn: ({ signal }) => pricingApi.reviews(signal) });

export function useKeepPrices() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ productId, body }: { productId: string; body: KeepPricesRequest }) =>
      pricingApi.keepPrices(productId, body),
    onSettled: () => client.invalidateQueries({ queryKey: pricingKeys.reviews() }),
  });
}
