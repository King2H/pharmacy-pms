import { AMOUNT_PATTERN, EXPENSE_METHODS, type ExpenseMethod, Money } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { FormField } from '../../components/FormField.js';
import {
  ReferenceReuseFields,
  referenceUse,
  reuseErrorMessage,
  useReferenceReuse,
} from '../../components/ReferenceReuse.js';
import { SelectField } from '../../components/SelectField.js';
import { fieldIssue } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { ExpenseCategoryPicker, type PickedCategory } from './ExpenseCategoryPicker.js';
import { useRecordExpense } from './queries.js';

const isAmount = (value: string) => AMOUNT_PATTERN.test(value.trim()) && !value.includes('-');

/**
 * `/expenses/new` (#127): record an expense once. Finance records any; a cashier (expenses.record) only cash paid
 * from the drawer of their open shift, today. Every method but cash needs its cheque number or transaction id.
 */
export function ExpenseFormPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { permissions } = useSignedIn();
  const finance = permissions.includes('finance.manage');
  const record = useRecordExpense();
  const reuse = useReferenceReuse(record.error);
  const [category, setCategory] = useState<PickedCategory | null>(null);
  const [payee, setPayee] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [vat, setVat] = useState('');
  const [method, setMethod] = useState<ExpenseMethod>('cash');
  const [reference, setReference] = useState('');
  const [fromDrawer, setFromDrawer] = useState(!finance);
  const [expenseDate, setExpenseDate] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  // One key per document: sent again on a retry, it returns what the first press made (#186).
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const cash = method === 'cash';
  const drawer = cash && fromDrawer;
  const amountError = !isAmount(amount) || !Money.of(amount).isPositive() ? t('expenses.amountInvalid') : undefined;
  const vatError =
    vat.trim() === ''
      ? undefined
      : !isAmount(vat)
        ? t('expenses.amountInvalid')
        : !amountError && !Money.of(vat).lessThan(Money.of(amount))
          ? t('expenses.vatTooLarge')
          : undefined;
  const referenceMissing = !cash && reference.trim() === '';
  const server = (field: string) => fieldIssue(record.error, field)?.message;
  const invalid = !category || payee.trim() === '' || amountError || vatError || referenceMissing;

  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to={finance || permissions.includes('reports.all') ? '/expenses' : '/shift'}>
          {finance || permissions.includes('reports.all') ? t('expenses.backToExpenses') : t('expenses.backToShift')}
        </Link>
      </p>
      <h1 id="page-title">{t('expenses.recordTitle')}</h1>
      {!finance && <p>{t('expenses.drawerOnly')}</p>}
      <form
        noValidate
        className="product-form"
        onSubmit={(event) => {
          event.preventDefault();
          setTried(true);
          if (invalid || !category || !reuse.complete) return;
          record.mutate(
            {
              idempotencyKey,
              categoryId: category.id,
              payee: payee.trim(),
              description: description.trim() || null,
              amount: amount.trim(),
              vatAmount: vat.trim() || '0',
              method,
              reference: cash ? null : reference.trim(),
              fromDrawer: drawer,
              expenseDate: drawer ? null : expenseDate,
              ...reuse.input(),
            },
            { onSuccess: (expense) => void navigate(`/expenses/${expense.id}`) },
          );
        }}
      >
        {record.error && !referenceUse(record.error) && (
          <p role="alert" className="form-error">
            {reuseErrorMessage(t, record.error)}
          </p>
        )}
        <ExpenseCategoryPicker
          label={t('expenses.category')}
          value={category}
          onChange={setCategory}
          error={tried && !category ? t('expenses.chooseCategory') : server('categoryId')}
        />
        <FormField
          label={t('expenses.payee')}
          hint={t('expenses.payeeHint')}
          maxLength={120}
          value={payee}
          error={tried && payee.trim() === '' ? t('errors.required') : server('payee')}
          onChange={(event) => setPayee(event.target.value)}
        />
        <FormField
          label={t('expenses.amount')}
          hint={t('expenses.amountHint')}
          inputMode="decimal"
          value={amount}
          error={tried ? amountError : undefined}
          onChange={(event) => setAmount(event.target.value)}
        />
        <FormField
          label={t('expenses.vatOptional')}
          hint={t('expenses.vatHint')}
          inputMode="decimal"
          value={vat}
          error={tried ? vatError : server('vatAmount')}
          onChange={(event) => setVat(event.target.value)}
        />
        {finance ? (
          <>
            <SelectField
              label={t('expenses.method')}
              value={method}
              onChange={(event) => setMethod(event.target.value as ExpenseMethod)}
            >
              {EXPENSE_METHODS.map((value) => (
                <option key={value} value={value}>
                  {t(`expenses.methods.${value}`)}
                </option>
              ))}
            </SelectField>
            {cash ? (
              <label>
                <input type="checkbox" checked={fromDrawer} onChange={(event) => setFromDrawer(event.target.checked)} />{' '}
                {t('expenses.fromDrawer')}
              </label>
            ) : (
              <>
                <FormField
                  label={t('expenses.reference')}
                  hint={t('expenses.referenceHint')}
                  maxLength={80}
                  value={reference}
                  error={tried && referenceMissing ? t('expenses.referenceNeeded') : server('reference')}
                  onChange={(event) => setReference(event.target.value)}
                />
                <ReferenceReuseFields reuse={reuse} checked={tried} />
              </>
            )}
            {!drawer && <DateField label={t('expenses.dateOptional')} value={expenseDate} onChange={setExpenseDate} />}
          </>
        ) : null}
        <div className="field">
          <label htmlFor="expense-description">{t('expenses.description')}</label>
          <textarea
            id="expense-description"
            rows={2}
            maxLength={500}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
        <button type="submit" className="primary" disabled={record.isPending}>
          {t('expenses.record')}
        </button>
      </form>
    </section>
  );
}
