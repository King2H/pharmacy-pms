import { EXPENSE_STATUSES, type ExpenseQuery, type ExpenseSummary } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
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
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('expenses.title')}</h1>
        {permissions.includes('finance.manage') && (
          <span>
            <Link to="/expense-categories">{t('nav.expenseCategories')}</Link>{' '}
            <Link className="button primary" to="/expenses/new">
              {t('expenses.record')}
            </Link>
          </span>
        )}
      </div>
      <div className="filters" role="search" aria-label={t('expenses.filters')}>
        <DateField
          label={t('expenses.from')}
          value={from}
          onChange={(value) => {
            setFrom(value);
            setPage(1);
          }}
        />
        <DateField
          label={t('expenses.to')}
          value={to}
          onChange={(value) => {
            setTo(value);
            setPage(1);
          }}
        />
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
        <div className="field">
          <label htmlFor="expense-search">{t('expenses.search')}</label>
          <input
            id="expense-search"
            type="search"
            autoComplete="off"
            value={payeeText}
            aria-describedby="expense-search-hint"
            onChange={(event) => setPayeeText(event.target.value)}
          />
          <p id="expense-search-hint" className="field-hint">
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
      </div>
      <QueryState query={expenses}>
        {(result) => (
          <>
            <h2>{t('expenses.byCategory')}</h2>
            {result.byCategory.length === 0 ? (
              <p className="muted">{t('expenses.nothingSpent')}</p>
            ) : (
              <table aria-label={t('expenses.byCategory')}>
                <thead>
                  <tr>
                    <th scope="col">{t('expenses.category')}</th>
                    <th scope="col">{t('expenses.count')}</th>
                    <th scope="col">{t('expenses.amount')}</th>
                    <th scope="col">{t('expenses.vat')}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.byCategory.map((line) => (
                    <tr key={line.category.id}>
                      <td>{categoryName(line.category)}</td>
                      <td className="number">{line.count}</td>
                      <td className="number">{birr(line.amount)}</td>
                      <td className="number">{birr(line.vatAmount)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={2}>
                      {t('expenses.total')}
                    </th>
                    <td className="number">
                      <strong>{birr(result.totalAmount)}</strong>
                    </td>
                    <td className="number">{birr(result.totalVat)}</td>
                  </tr>
                </tfoot>
              </table>
            )}
            <h2>{t('expenses.listTitle')}</h2>
            {result.expenses.length === 0 ? (
              <p className="muted">{t('expenses.none')}</p>
            ) : (
              <>
                <ExpenseTable expenses={result.expenses} />
                <div className="pager">
                  {page > 1 && (
                    <button type="button" onClick={() => setPage(page - 1)}>
                      {t('expenses.previous')}
                    </button>
                  )}
                  <span className="muted">
                    {t('expenses.showing', { shown: result.expenses.length, total: result.total })}
                  </span>
                  {page * PAGE_SIZE < result.total && (
                    <button type="button" onClick={() => setPage(page + 1)}>
                      {t('expenses.next')}
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </QueryState>
    </section>
  );
}

function ExpenseTable({ expenses }: { expenses: readonly ExpenseSummary[] }) {
  const { t } = useTranslation();
  const birr = useBirr();
  const categoryName = useCategoryName();
  return (
    <div className="table-scroll">
      <table aria-label={t('expenses.listTitle')}>
        <thead>
          <tr>
            <th scope="col">{t('expenses.number')}</th>
            <th scope="col">{t('expenses.date')}</th>
            <th scope="col">{t('expenses.category')}</th>
            <th scope="col">{t('expenses.payee')}</th>
            <th scope="col">{t('expenses.method')}</th>
            <th scope="col">{t('expenses.amount')}</th>
            <th scope="col">{t('expenses.status')}</th>
          </tr>
        </thead>
        <tbody>
          {expenses.map((expense) => (
            <tr key={expense.id}>
              <td>
                <Link to={`/expenses/${expense.id}`}>{expense.number}</Link>
              </td>
              <td>
                <DateText value={expense.expenseDate} />
              </td>
              <td>{categoryName(expense.category)}</td>
              <td>{expense.payee}</td>
              <td>
                {t(`expenses.methods.${expense.method}`)}
                {expense.fromDrawer && ` · ${t('expenses.drawer')}`}
                {expense.reference && ` · ${expense.reference}`}
              </td>
              <td className="number">{birr(expense.amount)}</td>
              <td>{t(`expenses.statuses.${expense.status}`)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
