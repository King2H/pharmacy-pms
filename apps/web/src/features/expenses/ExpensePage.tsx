import type { Expense } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { AttachmentList } from '../../components/AttachmentList.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { Button, DetailList, Input, PageContainer, PageHeader } from '../../components/ui/index.js';
import { fieldHint, fieldLabel, fieldStack, formAlert, formPanel } from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={
            finance || permissions.includes('reports.all')
              ? { to: '/expenses', label: t('expenses.backToExpenses') }
              : { to: '/shift', label: t('expenses.backToShift') }
          }
          title={<span id="page-title">{t('expenses.expenseTitle', { number: expense.number })}</span>}
          actions={
            finance &&
            expense.status === 'posted' &&
            !voiding && <Button onClick={() => setVoiding(true)}>{t('expenses.void')}</Button>
          }
        />
        {voidExpense.error && (
          <p role="alert" className={formAlert}>
            {errorMessage(t, voidExpense.error)}
          </p>
        )}
        {voiding && (
          <form
            className={formPanel}
            onSubmit={(event) => {
              event.preventDefault();
              if (reason.trim()) voidExpense.mutate({ reason: reason.trim() }, { onSuccess: () => setVoiding(false) });
            }}
          >
            <div className={`${fieldStack} mb-4 max-w-xl`}>
              <label htmlFor="void-reason" className={fieldLabel}>
                {t('expenses.voidReason')}
              </label>
              <Input
                id="void-reason"
                maxLength={500}
                value={reason}
                autoFocus
                onChange={(event) => setReason(event.target.value)}
              />
              {expense.shift && <p className={fieldHint}>{t('expenses.voidDrawerHint')}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="danger" disabled={!reason.trim() || voidExpense.isPending}>
                {t('expenses.confirmVoid')}
              </Button>
              <Button onClick={() => setVoiding(false)}>{t('expenses.keep')}</Button>
            </div>
          </form>
        )}
        <DetailList
          items={[
            { label: t('expenses.status'), value: t(`expenses.statuses.${expense.status}`) },
            { label: t('expenses.date'), value: <DateText value={expense.expenseDate} /> },
            { label: t('expenses.category'), value: categoryName(expense.category) },
            { label: t('expenses.payee'), value: expense.payee },
            { label: t('expenses.amount'), value: <strong className="font-semibold">{birr(expense.amount)}</strong> },
            { label: t('expenses.vat'), value: birr(expense.vatAmount) },
            {
              label: t('expenses.method'),
              value: (
                <>
                  {t(`expenses.methods.${expense.method}`)}
                  {expense.shift && ` · ${t('expenses.fromShift', { number: expense.shift.number })}`}
                </>
              ),
            },
            { label: t('expenses.reference'), value: expense.reference ?? none },
            { label: t('expenses.description'), value: expense.description ?? none },
            {
              label: t('expenses.recordedBy'),
              value: (
                <>
                  {expense.createdBy.name} · <DateText value={expense.createdAt} dateTime />
                </>
              ),
            },
            expense.voidReason
              ? {
                  label: t('expenses.voidReason'),
                  value: (
                    <>
                      {expense.voidReason}
                      {expense.voidedBy && ` · ${expense.voidedBy.name}`}
                    </>
                  ),
                }
              : null,
          ]}
        />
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
    </PageContainer>
  );
}
