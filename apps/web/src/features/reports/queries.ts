import type {
  ExceptionDocumentsQuery,
  ExceptionsReportQuery,
  ProfitabilityDocumentsQuery,
  ProfitabilityQuery,
  SalesReportDocumentsQuery,
  SalesReportQuery,
} from '@pms/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { reportsApi } from './api.js';

export const reportKeys = {
  all: ['reports'] as const,
  sales: (query: SalesReportQuery) => [...reportKeys.all, 'sales', query] as const,
  salesDocuments: (query: SalesReportDocumentsQuery) => [...reportKeys.all, 'sales', 'documents', query] as const,
  profitability: (query: ProfitabilityQuery) => [...reportKeys.all, 'profitability', query] as const,
  profitabilityDocuments: (query: ProfitabilityDocumentsQuery) =>
    [...reportKeys.all, 'profitability', 'documents', query] as const,
  exceptions: (query: ExceptionsReportQuery) => [...reportKeys.all, 'exceptions', query] as const,
  exceptionDocuments: (query: ExceptionDocumentsQuery) =>
    [...reportKeys.all, 'exceptions', 'documents', query] as const,
};

export const useSalesReport = (query: SalesReportQuery | null) =>
  useQuery({
    queryKey: reportKeys.sales(query ?? { from: '', to: '', scope: 'branch', groupBy: 'day' }),
    queryFn: ({ signal }) => reportsApi.sales(query!, signal),
    enabled: query !== null,
    placeholderData: keepPreviousData,
  });

export const useSalesReportDocuments = (query: SalesReportDocumentsQuery) =>
  useQuery({
    queryKey: reportKeys.salesDocuments(query),
    queryFn: ({ signal }) => reportsApi.salesDocuments(query, signal),
    placeholderData: keepPreviousData,
  });

export const useProfitability = (query: ProfitabilityQuery | null) =>
  useQuery({
    queryKey: reportKeys.profitability(query ?? { from: '', to: '', scope: 'branch', groupBy: 'product' }),
    queryFn: ({ signal }) => reportsApi.profitability(query!, signal),
    enabled: query !== null,
    placeholderData: keepPreviousData,
  });

export const useProfitabilityDocuments = (query: ProfitabilityDocumentsQuery) =>
  useQuery({
    queryKey: reportKeys.profitabilityDocuments(query),
    queryFn: ({ signal }) => reportsApi.profitabilityDocuments(query, signal),
    placeholderData: keepPreviousData,
  });

export const useExceptionsReport = (query: ExceptionsReportQuery | null) =>
  useQuery({
    queryKey: reportKeys.exceptions(query ?? { from: '', to: '', scope: 'branch' }),
    queryFn: ({ signal }) => reportsApi.exceptions(query!, signal),
    enabled: query !== null,
    placeholderData: keepPreviousData,
  });

export const useExceptionDocuments = (query: ExceptionDocumentsQuery) =>
  useQuery({
    queryKey: reportKeys.exceptionDocuments(query),
    queryFn: ({ signal }) => reportsApi.exceptionDocuments(query, signal),
    placeholderData: keepPreviousData,
  });
