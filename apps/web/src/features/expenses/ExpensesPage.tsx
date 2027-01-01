import { EXPENSE_STATUSES, type ExpenseQuery, type ExpenseSummary } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import {
  Button,
  ButtonLink,
  EmptyState,
  FilterBar,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
  TotalRow,
} from '../../components/ui/index.js';
import { fieldHint, fieldLabel, fieldStack, sectionHeading, textLink } from '../../components/ui/styles.js';
import { useSignedIn } from '../auth/index.js';
import { useBirr } from '../shifts/index.js';
import { ExpenseCategoryPicker, type PickedCategory, useCategoryName } from './ExpenseCategoryPicker.js';
import { useExpenses } from './queries.js';

const PAGE_SIZE = 50;
/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;
const STATUSES = [...EXPENSE_STATUSES, 'all'] as const;

/** `/expenses` (#127): the branch's expenses in a period, filtered, with what was spent in each category. */
export function ExpensesPage() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const birr = useBirr();
  const categoryName = useCategoryName();
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [category, setCategory] = useState<PickedCategory | null>(null);
  const [payeeText, setPayeeText] = useState('');
  const [payee, setPayee] = useState('');
  const [status, setStatus] = useState<ExpenseQuery['status']>('posted');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (payeeText.trim() !== payee) {
        setPayee(payeeText.trim());
        setPage(1);
      }
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  });

  const expenses = useExpenses({
    from: from ?? undefined,
    to: to ?? undefined,
    categoryId: category?.id,
    payee: payee || undefined,
    status,
    page,
    pageSize: PAGE_SIZE,
  });

  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('expenses.title')}</span>}
          actions={
            permissions.includes('finance.manage') && (
              <>
                <ButtonLink variant="quiet" to="/expense-categories">
                  {t('nav.expenseCategories')}
                </ButtonLink>
                <ButtonLink variant="primary" to="/expenses/new">
                  {t('expenses.record')}
                </ButtonLink>
              </>
            )
          }
        />
        <FilterBar role="search" label={t('expenses.filters')}>
          {/* Day, month, year and Today sit on one line: one column is too narrow for them. */}
          <div className="sm:col-span-2">
            <DateField
              label={t('expenses.from')}
              value={from}
              onChange={(value) => {
                setFrom(value);
                setPage(1);
              }}
            />
          </div>
          <div className="sm:col-span-2">
            <DateField
              label={t('expenses.to')}
              value={to}
              onChange={(value) => {
                setTo(value);
                setPage(1);
              }}
            />
          </div>
          <ExpenseCategoryPicker
            label={t('expenses.category')}
            status="all"
            clearable
            value={category}
            onChange={(value) => {
              setCategory(value);
              setPage(1);
            }}
          />
          <div className={fieldStack}>
            <label htmlFor="expense-search" className={fieldLabel}>
              {t('expenses.search')}
            </label>
            <Input
              id="expense-search"
              type="search"
              autoComplete="off"
              value={payeeText}
              aria-describedby="expense-search-hint"
              onChange={(event) => setPayeeText(event.target.value)}
            />
            <p id="expense-search-hint" className={fieldHint}>
              {t('expenses.searchHint')}
            </p>
          </div>
          <SelectField
            label={t('expenses.status')}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as ExpenseQuery['status']);
              setPage(1);
            }}
          >
            {STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(`expenses.statuses.${value}`)}
              </option>
            ))}
          </SelectField>
        </FilterBar>
        <QueryState query={expenses}>
          {(result) => (
            <>
              {result.byCategory.length === 0 ? (
                <>
                  <h2 className={sectionHeading}>{t('expenses.byCategory')}</h2>
                  <EmptyState message={t('expenses.nothingSpent')} />
                </>
              ) : (
                <Table caption={t('expenses.byCategory')}>
                  <thead>
                    <tr>
                      <Th>{t('expenses.category')}</Th>
                      <Th numeric>{t('expenses.count')}</Th>
                      <Th numeric>{t('expenses.amount')}</Th>
                      <Th numeric>{t('expenses.vat')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.byCategory.map((line) => (
                      <tr key={line.category.id}>
                        <Td>{categoryName(line.category)}</Td>
                        <Td numeric>{line.count}</Td>
                        <Td numeric>{birr(line.amount)}</Td>
                        <Td numeric>{birr(line.vatAmount)}</Td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <TotalRow>
                      <Th scope="row" colSpan={2}>
                        {t('expenses.total')}
                      </Th>
                      <Td numeric>
                        <strong className="font-semibold">{birr(result.totalAmount)}</strong>
                      </Td>
                      <Td numeric>{birr(result.totalVat)}</Td>
                    </TotalRow>
                  </tfoot>
                </Table>
              )}
              {result.expenses.length === 0 ? (
                <>
                  <h2 className={sectionHeading}>{t('expenses.listTitle')}</h2>
                  <EmptyState message={t('expenses.none')} />
                </>
              ) : (
                <>
                  <ExpenseTable expenses={result.expenses} />
                  <div className="flex flex-wrap items-center gap-2">
                    {page > 1 && <Button onClick={() => setPage(page - 1)}>{t('expenses.previous')}</Button>}
                    <span className="text-body text-text-muted">
                      {t('expenses.showing', { shown: result.expenses.length, total: result.total })}
                    </span>
                    {page * PAGE_SIZE < result.total && (
                      <Button onClick={() => setPage(page + 1)}>{t('expenses.next')}</Button>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </QueryState>
      </section>
    </PageContainer>
  );
}

function ExpenseTable({ expenses }: { expenses: readonly ExpenseSummary[] }) {
  const { t } = useTranslation();
  const birr = useBirr();
  const categoryName = useCategoryName();
  return (
    <Table caption={t('expenses.listTitle')}>
      <thead>
        <tr>
          <Th>{t('expenses.number')}</Th>
          <Th>{t('expenses.date')}</Th>
          <Th>{t('expenses.category')}</Th>
          <Th>{t('expenses.payee')}</Th>
          <Th>{t('expenses.method')}</Th>
          <Th numeric>{t('expenses.amount')}</Th>
          <Th>{t('expenses.status')}</Th>
        </tr>
      </thead>
      <tbody>
        {expenses.map((expense) => (
          <tr key={expense.id}>
            <Td>
              <Link to={`/expenses/${expense.id}`} className={textLink}>
                {expense.number}
              </Link>
            </Td>
            <Td>
              <DateText value={expense.expenseDate} />
            </Td>
            <Td>{categoryName(expense.category)}</Td>
            <Td>{expense.payee}</Td>
            <Td>
              {t(`expenses.methods.${expense.method}`)}
              {expense.fromDrawer && ` · ${t('expenses.drawer')}`}
              {expense.reference && ` · ${expense.reference}`}
            </Td>
            <Td numeric>{birr(expense.amount)}</Td>
            <Td>{t(`expenses.statuses.${expense.status}`)}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
