import type {
  OpeningStock,
  OpeningStockReport,
  OpeningStockRequest,
  SetStockLevelRequest,
  StockLevelResponse,
  StockOnHand,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const inventoryApi = {
  stockLevel: (productId: string, signal?: AbortSignal) =>
    api.get<StockLevelResponse>(`/products/${productId}/stock-level`, { signal }),
  setStockLevel: (productId: string, body: SetStockLevelRequest) =>
    api.put<StockLevelResponse>(`/products/${productId}/stock-level`, body),
  stockOnHand: (productId: string, signal?: AbortSignal) =>
    api.get<StockOnHand>(`/products/${productId}/stock`, { signal }),
  openingStock: (signal?: AbortSignal) => api.get<OpeningStock[]>('/opening-stock', { signal }),
  checkOpeningStock: (body: OpeningStockRequest) => api.post<OpeningStockReport>('/imports/opening-stock/check', body),
  postOpeningStock: (body: OpeningStockRequest) => api.post<OpeningStock>('/imports/opening-stock', body),
};
