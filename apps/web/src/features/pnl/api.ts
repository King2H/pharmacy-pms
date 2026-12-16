import type {
  ProfitAndLoss,
  ProfitAndLossDocuments,
  ProfitAndLossDocumentsQuery,
  ProfitAndLossQuery,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const pnlApi = {
  report: (query: ProfitAndLossQuery, signal?: AbortSignal) =>
    api.get<ProfitAndLoss>('/profit-and-loss', { query, signal }),
  documents: (query: ProfitAndLossDocumentsQuery, signal?: AbortSignal) =>
    api.get<ProfitAndLossDocuments>('/profit-and-loss/documents', { query, signal }),
};
