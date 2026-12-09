import type {
  MarkupCap,
  MarkupCapListResponse,
  ProductPricesResponse,
  SetMarkupCapRequest,
  SetPriceRequest,
  SetPriceResponse,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const pricingApi = {
  prices: (productId: string, signal?: AbortSignal) =>
    api.get<ProductPricesResponse>(`/products/${productId}/prices`, { signal }),
  setPrice: (productId: string, unitId: string, body: SetPriceRequest) =>
    api.post<SetPriceResponse>(`/products/${productId}/units/${unitId}/prices`, body),
  cancelPrice: (productId: string, priceId: string) =>
    api.post<ProductPricesResponse>(`/products/${productId}/prices/${priceId}/cancel`),
  markupCaps: (signal?: AbortSignal) => api.get<MarkupCapListResponse>('/markup-caps', { signal }),
  setMarkupCap: (categoryId: string, body: SetMarkupCapRequest) =>
    api.put<MarkupCap>(`/markup-caps/${categoryId}`, body),
};
