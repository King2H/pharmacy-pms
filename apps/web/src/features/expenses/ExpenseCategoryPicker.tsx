import type { ExpenseCategory } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { SearchPicker } from '../../components/SearchPicker.js';
import { expensesApi } from './api.js';
import { expenseKeys } from './queries.js';

export type PickedCategory = Pick<ExpenseCategory, 'id' | 'code' | 'nameEn' | 'nameAm'>;

/** The category in the reader's language. */
export function useCategoryName() {
  const { i18n } = useTranslation();
  return (category: Pick<ExpenseCategory, 'nameEn' | 'nameAm'>) =>
    (i18n.language === 'am' && category.nameAm) || category.nameEn;
}

/** An expense category, found by typing part of its name (either language) or code. */
export function ExpenseCategoryPicker({
  label,
  value,
  onChange,
  status = 'active',
  error,
  clearable = false,
}: {
  label: string;
  value: PickedCategory | null;
  onChange: (category: PickedCategory | null) => void;
  status?: 'active' | 'all';
  error?: string;
  clearable?: boolean;
}) {
  const name = useCategoryName();
  return (
    <SearchPicker
      label={label}
      value={value}
      onChange={onChange}
      queryKey={[...expenseKeys.all, 'pick', status]}
      search={async (search, limit, signal) =>
        (await expensesApi.categories({ search: search || undefined, status, limit }, signal)).categories
      }
      itemKey={(category) => category.id}
      itemLabel={(category) => `${name(category)} (${category.code})`}
      error={error}
      clearable={clearable}
      required={!clearable}
    />
  );
}
