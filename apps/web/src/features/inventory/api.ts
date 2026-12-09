import type { SetStockLevelRequest, StockLevelResponse } from '@pms/shared';
import { api } from '../../lib/api.js';

export const inventoryApi = {
  stockLevel: (productId: string, signal?: AbortSignal) =>
    api.get<StockLevelResponse>(`/products/${productId}/stock-level`, { signal }),
  setStockLevel: (productId: string, body: SetStockLevelRequest) =>
    api.put<StockLevelResponse>(`/products/${productId}/stock-level`, body),
};
