import { EXPENSE_CATEGORY_CODE_PATTERN, type ExpenseCategory, type ExpenseCategoryQuery } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import {
  Button,
  Checkbox,
  EmptyState,
  FilterBar,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { fieldLabel, fieldStack, formAlert, formPanel } from '../../components/ui/styles.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { useCategoryName } from './ExpenseCategoryPicker.js';
import { useCreateExpenseCategory, useExpenseCategories, useUpdateExpenseCategory } from './queries.js';

/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;

/**
 * `/expense-categories` (#127): what the pharmacy spends on, in both languages. Finance adds one, renames it or
 * switches it off; its code never changes and it is never deleted, so past expenses keep their category.
 */
export function ExpenseCategoriesPage() {
  const { t } = useTranslation();
  const name = useCategoryName();
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<ExpenseCategoryQuery['status']>('all');
  const [editing, setEditing] = useState<ExpenseCategory | 'new' | null>(null);
  const categories = useExpenseCategories({ status, search: search || undefined });

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchText.trim() !== search) setSearch(searchText.trim());
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  });

  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/expenses', label: t('expenses.backToExpenses') }}
          title={<span id="page-title">{t('expenseCategories.title')}</span>}
          actions={
            editing === null && (
              <Button variant="primary" onClick={() => setEditing('new')}>
                {t('expenseCategories.add')}
              </Button>
            )
          }
        />
        {editing !== null && (
          <CategoryEditor
            key={editing === 'new' ? 'new' : editing.id}
            category={editing === 'new' ? undefined : editing}
            onDone={() => setEditing(null)}
          />
        )}
        <FilterBar role="search" label={t('expenseCategories.filters')}>
          <div className={fieldStack}>
            <label htmlFor="category-search" className={fieldLabel}>
              {t('expenseCategories.search')}
            </label>
            <Input
              id="category-search"
              type="search"
              autoComplete="off"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
            />
          </div>
          <SelectField
            label={t('products.status')}
            value={status}
            onChange={(event) => setStatus(event.target.value as ExpenseCategoryQuery['status'])}
          >
            <option value="active">{t('products.statuses.active')}</option>
            <option value="inactive">{t('products.statuses.inactive')}</option>
            <option value="all">{t('products.statuses.all')}</option>
          </SelectField>
        </FilterBar>
        <QueryState query={categories}>
          {({ categories: list }) =>
            list.length === 0 ? (
              <div role="status">
                <EmptyState message={t('expenseCategories.none')} />
              </div>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>{t('expenseCategories.code')}</Th>
                    <Th>{t('expenseCategories.name')}</Th>
                    <Th>{t('admin.active')}</Th>
                    <Th>
                      <span className="visually-hidden">{t('expenseCategories.edit')}</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((category) => (
                    <tr key={category.id}>
                      <Td>
                        <code>{category.code}</code>
                      </Td>
                      <Td>{name(category)}</Td>
                      <Td>{category.isActive ? t('common.yes') : t('common.no')}</Td>
                      <Td>
                        <Button
                          onClick={() => setEditing(category)}
                          aria-label={t('expenseCategories.editNamed', { name: category.nameEn })}
                        >
                          {t('expenseCategories.edit')}
                        </Button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )
          }
        </QueryState>
      </section>
    </PageContainer>
  );
}

interface CategoryForm {
  code: string;
  nameEn: string;
  nameAm: string;
  isActive: boolean;
}

function CategoryEditor({ category, onDone }: { category?: ExpenseCategory; onDone: () => void }) {
  const { t } = useTranslation();
  const create = useCreateExpenseCategory();
  const update = useUpdateExpenseCategory();
  const mutation = category ? update : create;
  const { register, handleSubmit, formState } = useForm<CategoryForm>({
    defaultValues: {
      code: category?.code ?? '',
      nameEn: category?.nameEn ?? '',
      nameAm: category?.nameAm ?? '',
      isActive: category?.isActive ?? true,
    },
  });
  const taken = mutation.error instanceof ApiError && mutation.error.code === 'ALREADY_EXISTS';
  const error = (field: keyof CategoryForm, own?: string): string | undefined => {
    if (formState.errors[field]) return own ?? t('errors.required');
    if (taken && (mutation.error as ApiError).details.field === field) return t(`expenseCategories.taken.${field}`);
    return fieldIssue(mutation.error, field)?.message;
  };
  const anyFieldError = mutation.error instanceof ApiError && (mutation.error.issues.length > 0 || taken);

  const onSubmit = handleSubmit((form) => {
    const names = { nameEn: form.nameEn.trim(), nameAm: form.nameAm.trim() === '' ? null : form.nameAm.trim() };
    if (category)
      update.mutate({ id: category.id, body: { ...names, isActive: form.isActive } }, { onSuccess: onDone });
    else create.mutate({ ...names, code: form.code.trim().toUpperCase() }, { onSuccess: onDone });
  });

  return (
    <form
      className={`${formPanel} flex max-w-2xl flex-col gap-4`}
      onSubmit={onSubmit}
      noValidate
      aria-labelledby="category-form-title"
    >
      <h2 id="category-form-title" className="m-0 text-section font-semibold text-text">
        {category ? t('expenseCategories.editTitle', { name: category.nameEn }) : t('expenseCategories.addTitle')}
      </h2>
      {mutation.error && !anyFieldError && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {errorMessage(t, mutation.error)}
        </p>
      )}
      {category ? (
        <p className="m-0 text-body text-text">
          {t('expenseCategories.code')}: <code>{category.code}</code>
        </p>
      ) : (
        <FormField
          label={t('expenseCategories.code')}
          hint={t('expenseCategories.codeHint')}
          autoComplete="off"
          autoFocus
          error={error('code', t('expenseCategories.codeHint'))}
          {...register('code', { validate: (value) => EXPENSE_CATEGORY_CODE_PATTERN.test(value.trim().toUpperCase()) })}
        />
      )}
      <FormField
        label={t('expenseCategories.nameEn')}
        error={error('nameEn')}
        {...register('nameEn', { validate: (value) => value.trim() !== '' && value.trim().length <= 80 })}
      />
      <FormField label={t('expenseCategories.nameAm')} error={error('nameAm')} {...register('nameAm')} />
      {category && <Checkbox label={t('expenseCategories.activeHelp')} {...register('isActive')} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={mutation.isPending}>
          {category ? t('common.save') : t('expenseCategories.add')}
        </Button>
        <Button onClick={onDone}>{t('common.cancel')}</Button>
      </div>
    </form>
  );
}
