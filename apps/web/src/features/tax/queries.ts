import type {
  ScheduleTaxRateRequest,
  ScheduleTaxRegimeRequest,
  TaxSummaryQuery,
  WithdrawTaxChangeRequest,
} from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { taxApi } from './api.js';

export const taxKeys = {
  all: ['tax'] as const,
  configuration: () => [...taxKeys.all, 'configuration'] as const,
  summary: (query: TaxSummaryQuery) => [...taxKeys.all, 'summary', query] as const,
};

export const useTaxConfiguration = () =>
  useQuery({ queryKey: taxKeys.configuration(), queryFn: ({ signal }) => taxApi.configuration(signal) });

/** The tax summary of a period; null while the period is not complete. */
export const useTaxSummary = (query: TaxSummaryQuery | null) =>
  useQuery({
    queryKey: taxKeys.summary(query as TaxSummaryQuery),
    queryFn: ({ signal }) => taxApi.summary(query as TaxSummaryQuery, signal),
    enabled: query !== null,
    placeholderData: keepPreviousData,
  });

function useTaxMutation<V>(mutationFn: (variables: V) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => client.invalidateQueries({ queryKey: taxKeys.all }) });
}

export const useScheduleTaxRegime = () =>
  useTaxMutation((body: ScheduleTaxRegimeRequest) => taxApi.scheduleRegime(body));
export const useScheduleTaxRate = () => useTaxMutation((body: ScheduleTaxRateRequest) => taxApi.scheduleRate(body));
export const useWithdrawTaxChange = () =>
  useTaxMutation(({ type, id, body }: { type: 'regimes' | 'rates'; id: string; body: WithdrawTaxChangeRequest }) =>
    taxApi.withdraw(type, id, body),
  );
