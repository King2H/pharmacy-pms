import type {
  CashDrawer,
  CashDrawerListResponse,
  CashMovementRequest,
  CloseShiftRequest,
  CurrentShiftResponse,
  OpenShiftRequest,
  Shift,
  ShiftListResponse,
  ShiftQuery,
  UpdateCashDrawerRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const shiftsApi = {
  drawers: (signal?: AbortSignal) => api.get<CashDrawerListResponse>('/cash-drawers', { signal }),
  createDrawer: (body: { name: string }) => api.post<CashDrawer>('/cash-drawers', body),
  updateDrawer: (id: string, body: UpdateCashDrawerRequest) => api.patch<CashDrawer>(`/cash-drawers/${id}`, body),
  list: (query: Partial<ShiftQuery>, signal?: AbortSignal) => api.get<ShiftListResponse>('/shifts', { query, signal }),
  current: (signal?: AbortSignal) => api.get<CurrentShiftResponse>('/shifts/current', { signal }),
  one: (id: string, signal?: AbortSignal) => api.get<Shift>(`/shifts/${id}`, { signal }),
  open: (body: OpenShiftRequest) => api.post<Shift>('/shifts', body),
  moveCash: (id: string, body: CashMovementRequest) => api.post<Shift>(`/shifts/${id}/cash-movements`, body),
  close: (id: string, body: Partial<CloseShiftRequest> & Pick<CloseShiftRequest, 'denominations'>) =>
    api.post<Shift>(`/shifts/${id}/close`, body),
};
