import type {
  CreatePaymentMethodRequest,
  PaymentMethod,
  PaymentMethodListResponse,
  PaymentMethodQuery,
  UpdatePaymentMethodRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export type NewPaymentMethod = Pick<CreatePaymentMethodRequest, 'code' | 'nameEn' | 'kind'> &
  Partial<CreatePaymentMethodRequest>;

export const financeApi = {
  paymentMethods: (query: Partial<PaymentMethodQuery>, signal?: AbortSignal) =>
    api.get<PaymentMethodListResponse>('/payment-methods', { query, signal }),
  createPaymentMethod: (body: NewPaymentMethod) => api.post<PaymentMethod>('/payment-methods', body),
  updatePaymentMethod: (id: string, body: UpdatePaymentMethodRequest) =>
    api.patch<PaymentMethod>(`/payment-methods/${id}`, body),
};
