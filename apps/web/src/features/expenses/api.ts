import type {
  Attachment,
  CreateExpenseCategoryRequest,
  Expense,
  ExpenseCategory,
  ExpenseCategoryListResponse,
  ExpenseCategoryQuery,
  ExpenseListResponse,
  ExpenseQuery,
  RecordExpenseBody,
  UpdateExpenseCategoryRequest,
  VoidExpenseRequest,
} from '@pms/shared';
import { api, apiUrl } from '../../lib/api.js';

export type NewExpenseCategory = Pick<CreateExpenseCategoryRequest, 'code' | 'nameEn'> &
  Partial<CreateExpenseCategoryRequest>;

export const expensesApi = {
  categories: (query: Partial<ExpenseCategoryQuery>, signal?: AbortSignal) =>
    api.get<ExpenseCategoryListResponse>('/expense-categories', { query, signal }),
  createCategory: (body: NewExpenseCategory) => api.post<ExpenseCategory>('/expense-categories', body),
  updateCategory: (id: string, body: UpdateExpenseCategoryRequest) =>
    api.patch<ExpenseCategory>(`/expense-categories/${id}`, body),
  list: (query: Partial<ExpenseQuery>, signal?: AbortSignal) =>
    api.get<ExpenseListResponse>('/expenses', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<Expense>(`/expenses/${id}`, { signal }),
  record: (body: RecordExpenseBody) => api.post<Expense>('/expenses', body),
  void: (id: string, body: VoidExpenseRequest) => api.post<Expense>(`/expenses/${id}/void`, body),
  attach: (id: string, file: File) =>
    api.upload<Attachment>(`/expenses/${id}/attachments`, file, { fileName: file.name }),
  /** Where the browser loads a receipt itself (an image, or a PDF in a new tab). */
  fileUrl: (id: string, attachmentId: string) => apiUrl(`/expenses/${id}/attachments/${attachmentId}`),
};
