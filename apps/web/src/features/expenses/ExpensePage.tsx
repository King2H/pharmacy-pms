import type { Expense } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { AttachmentList } from '../../components/AttachmentList.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { useBirr } from '../shifts/index.js';
import { expensesApi } from './api.js';
import { useCategoryName } from './ExpenseCategoryPicker.js';
import { useAttachReceipt, useExpense, useVoidExpense } from './queries.js';

/** `/expenses/:id` (#127): one expense, its receipts, and a void with a reason. It is never edited. */
export function ExpensePage() {
  const { id = '' } = useParams();
  const expense = useExpense(id);
  return <QueryState query={expense}>{(e) => <ExpenseView expense={e} />}</QueryState>;
}

function ExpenseView({ expense }: { expense: Expense }) {
  const { t } = useTranslation();
  const { permissions, user } = useSignedIn();
  const birr = useBirr();
  const categoryName = useCategoryName();
  const voidExpense = useVoidExpense(expense.id);
  const attach = useAttachReceipt(expense.id);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const finance = permissions.includes('finance.manage');
  const none = t('common.none');
  return (
    <section aria-labelledby="page-title">
      <p>
        {finance || permissions.includes('reports.all') ? (
          <Link to="/expenses">{t('expenses.backToExpenses')}</Link>
        ) : (
          <Link to="/shift">{t('expenses.backToShift')}</Link>
        )}
      </p>
      <div className="page-head">
        <h1 id="page-title">{t('expenses.expenseTitle', { number: expense.number })}</h1>
        {finance && expense.status === 'posted' && !voiding && (
          <button type="button" onClick={() => setVoiding(true)}>
            {t('expenses.void')}
          </button>
        )}
      </div>
      {voidExpense.error && (
        <p role="alert" className="form-error">
          {errorMessage(t, voidExpense.error)}
        </p>
      )}
      {voiding && (
        <form
          className="panel"
          onSubmit={(event) => {
            event.preventDefault();
            if (reason.trim()) voidExpense.mutate({ reason: reason.trim() }, { onSuccess: () => setVoiding(false) });
          }}
        >
          <div className="field">
            <label htmlFor="void-reason">{t('expenses.voidReason')}</label>
            <input
              id="void-reason"
              maxLength={500}
              value={reason}
              autoFocus
              onChange={(event) => setReason(event.target.value)}
            />
            {expense.shift && <p className="field-hint">{t('expenses.voidDrawerHint')}</p>}
          </div>
          <button type="submit" className="primary" disabled={!reason.trim() || voidExpense.isPending}>
            {t('expenses.confirmVoid')}
          </button>{' '}
          <button type="button" onClick={() => setVoiding(false)}>
            {t('expenses.keep')}
          </button>
        </form>
      )}
      <dl className="details">
        <div>
          <dt>{t('expenses.status')}</dt>
          <dd>{t(`expenses.statuses.${expense.status}`)}</dd>
        </div>
        <div>
          <dt>{t('expenses.date')}</dt>
          <dd>
            <DateText value={expense.expenseDate} />
          </dd>
        </div>
        <div>
          <dt>{t('expenses.category')}</dt>
          <dd>{categoryName(expense.category)}</dd>
        </div>
        <div>
          <dt>{t('expenses.payee')}</dt>
          <dd>{expense.payee}</dd>
        </div>
        <div>
          <dt>{t('expenses.amount')}</dt>
          <dd>
            <strong>{birr(expense.amount)}</strong>
          </dd>
        </div>
        <div>
          <dt>{t('expenses.vat')}</dt>
          <dd>{birr(expense.vatAmount)}</dd>
        </div>
        <div>
          <dt>{t('expenses.method')}</dt>
          <dd>
            {t(`expenses.methods.${expense.method}`)}
            {expense.shift && ` · ${t('expenses.fromShift', { number: expense.shift.number })}`}
          </dd>
        </div>
        <div>
          <dt>{t('expenses.reference')}</dt>
          <dd>{expense.reference ?? none}</dd>
        </div>
        <div>
          <dt>{t('expenses.description')}</dt>
          <dd>{expense.description ?? none}</dd>
        </div>
        <div>
          <dt>{t('expenses.recordedBy')}</dt>
          <dd>
            {expense.createdBy.name} · <DateText value={expense.createdAt} dateTime />
          </dd>
        </div>
        {expense.voidReason && (
          <div>
            <dt>{t('expenses.voidReason')}</dt>
            <dd>
              {expense.voidReason}
              {expense.voidedBy && ` · ${expense.voidedBy.name}`}
            </dd>
          </div>
        )}
      </dl>
      <AttachmentList
        attachments={expense.attachments}
        fileUrl={(attachmentId) => expensesApi.fileUrl(expense.id, attachmentId)}
        canAttach={finance || expense.createdBy.id === user.id}
        upload={attach}
        texts={{
          title: t('expenses.receiptsTitle'),
          none: t('expenses.noReceipts'),
          attach: t('expenses.attach'),
          hint: t('prescriptions.attachHint'),
          uploading: t('prescriptions.uploading'),
          tooLarge: t('prescriptions.fileTooLarge'),
          photoOf: (name) => t('expenses.receiptOf', { name }),
        }}
      />
    </section>
  );
}
