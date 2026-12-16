import type {
  ScheduleTaxRateRequest,
  ScheduleTaxRegimeRequest,
  TaxConfiguration,
  TaxSummary,
  TaxSummaryQuery,
  WithdrawTaxChangeRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const taxApi = {
  configuration: (signal?: AbortSignal) => api.get<TaxConfiguration>('/tax/configuration', { signal }),
  scheduleRegime: (body: ScheduleTaxRegimeRequest) => api.post<TaxConfiguration>('/tax/regimes', body),
  scheduleRate: (body: ScheduleTaxRateRequest) => api.post<TaxConfiguration>('/tax/rates', body),
  withdraw: (type: 'regimes' | 'rates', id: string, body: WithdrawTaxChangeRequest) =>
    api.post<TaxConfiguration>(`/tax/${type}/${id}/withdraw`, body),
  summary: (query: TaxSummaryQuery, signal?: AbortSignal) => api.get<TaxSummary>('/tax/summary', { query, signal }),
};
