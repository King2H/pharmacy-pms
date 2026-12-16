import type {
  ExpenseCategoryQuery,
  ExpenseQuery,
  RecordExpenseBody,
  UpdateExpenseCategoryRequest,
  VoidExpenseRequest,
} from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { shiftKeys } from '../shifts/index.js';
import { expensesApi, type NewExpenseCategory } from './api.js';

/** Expenses and their categories move together; drawer cash also changes the shift. */
export const expenseKeys = {
  all: ['expenses'] as const,
  categories: (query: Partial<ExpenseCategoryQuery>) => [...expenseKeys.all, 'categories', query] as const,
  list: (query: Partial<ExpenseQuery>) => [...expenseKeys.all, 'list', query] as const,
  one: (id: string) => [...expenseKeys.all, 'one', id] as const,
};

export const useExpenseCategories = (query: Partial<ExpenseCategoryQuery>) =>
  useQuery({
    queryKey: expenseKeys.categories(query),
    queryFn: ({ signal }) => expensesApi.categories(query, signal),
    placeholderData: keepPreviousData,
  });

export const useExpenses = (query: Partial<ExpenseQuery>) =>
  useQuery({
    queryKey: expenseKeys.list(query),
    queryFn: ({ signal }) => expensesApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

export const useExpense = (id: string) =>
  useQuery({ queryKey: expenseKeys.one(id), queryFn: ({ signal }) => expensesApi.one(id, signal) });

function useExpensesMutation<V, R>(mutationFn: (variables: V) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: expenseKeys.all }),
        client.invalidateQueries({ queryKey: shiftKeys.all }),
      ]);
    },
  });
}

export const useCreateExpenseCategory = () =>
  useExpensesMutation((body: NewExpenseCategory) => expensesApi.createCategory(body));
export const useUpdateExpenseCategory = () =>
  useExpensesMutation(({ id, body }: { id: string; body: UpdateExpenseCategoryRequest }) =>
    expensesApi.updateCategory(id, body),
  );
export const useRecordExpense = () => useExpensesMutation((body: RecordExpenseBody) => expensesApi.record(body));
export const useVoidExpense = (id: string) =>
  useExpensesMutation((body: VoidExpenseRequest) => expensesApi.void(id, body));
export const useAttachReceipt = (id: string) => useExpensesMutation((file: File) => expensesApi.attach(id, file));
