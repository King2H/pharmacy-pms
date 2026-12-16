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

export const useTaxSummary = (query: TaxSummaryQuery) =>
  useQuery({
    queryKey: taxKeys.summary(query),
    queryFn: ({ signal }) => taxApi.summary(query, signal),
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
