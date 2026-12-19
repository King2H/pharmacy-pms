import type {
  ExceptionDocuments,
  ExceptionDocumentsQuery,
  ExceptionsReport,
  ExceptionsReportQuery,
  Profitability,
  ProfitabilityDocuments,
  ProfitabilityDocumentsQuery,
  ProfitabilityQuery,
  SalesReport,
  SalesReportDocuments,
  SalesReportDocumentsQuery,
  SalesReportQuery,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const reportsApi = {
  sales: (query: SalesReportQuery, signal?: AbortSignal) => api.get<SalesReport>('/reports/sales', { query, signal }),
  salesDocuments: (query: SalesReportDocumentsQuery, signal?: AbortSignal) =>
    api.get<SalesReportDocuments>('/reports/sales/documents', { query, signal }),
  profitability: (query: ProfitabilityQuery, signal?: AbortSignal) =>
    api.get<Profitability>('/reports/profitability', { query, signal }),
  profitabilityDocuments: (query: ProfitabilityDocumentsQuery, signal?: AbortSignal) =>
    api.get<ProfitabilityDocuments>('/reports/profitability/documents', { query, signal }),
  exceptions: (query: ExceptionsReportQuery, signal?: AbortSignal) =>
    api.get<ExceptionsReport>('/reports/exceptions', { query, signal }),
  exceptionDocuments: (query: ExceptionDocumentsQuery, signal?: AbortSignal) =>
    api.get<ExceptionDocuments>('/reports/exceptions/documents', { query, signal }),
};
