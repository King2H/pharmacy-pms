import type { SalesReportDocumentsQuery, SalesReportQuery } from '@pms/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { reportsApi } from './api.js';

export const reportKeys = {
  all: ['reports'] as const,
  sales: (query: SalesReportQuery) => [...reportKeys.all, 'sales', query] as const,
  salesDocuments: (query: SalesReportDocumentsQuery) => [...reportKeys.all, 'sales', 'documents', query] as const,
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
