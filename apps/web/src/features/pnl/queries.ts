import type { ProfitAndLossDocumentsQuery, ProfitAndLossQuery } from '@pms/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { pnlApi } from './api.js';

export const pnlKeys = {
  all: ['profit-and-loss'] as const,
  report: (query: ProfitAndLossQuery) => [...pnlKeys.all, 'report', query] as const,
  documents: (query: ProfitAndLossDocumentsQuery) => [...pnlKeys.all, 'documents', query] as const,
};

export const useProfitAndLoss = (query: ProfitAndLossQuery | null) =>
  useQuery({
    queryKey: pnlKeys.report(query ?? { from: '', to: '', scope: 'branch' }),
    queryFn: ({ signal }) => pnlApi.report(query!, signal),
    enabled: query !== null,
    placeholderData: keepPreviousData,
  });

export const useProfitAndLossDocuments = (query: ProfitAndLossDocumentsQuery) =>
  useQuery({
    queryKey: pnlKeys.documents(query),
    queryFn: ({ signal }) => pnlApi.documents(query, signal),
    placeholderData: keepPreviousData,
  });
