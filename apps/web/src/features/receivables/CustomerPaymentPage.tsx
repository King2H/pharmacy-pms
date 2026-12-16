import { Money, type CustomerPayment } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { useBirr } from '../shifts/index.js';
import {
  type AllocationChoice,
  AllocationFields,
  allocationProblem,
  allocationsOf,
  OLDEST_FIRST,
} from './Allocations.js';
import { methodName } from './labels.js';
import { useAllocateCustomerPayment, useCustomerPayment, useOpenSales, useVoidCustomerPayment } from './queries.js';

/**
 * `/customer-payments/:id` (#128): one payment, the sales it went to and what it keeps on account. Finance allocates
 * what is kept to the customer's open sales, or voids it with a reason; it is never changed.
 */
export function CustomerPaymentPage() {
  const { id = '' } = useParams();
  const payment = useCustomerPayment(id);
  return <QueryState query={payment}>{(p) => <PaymentView payment={p} />}</QueryState>;
}

function PaymentView({ payment }: { payment: CustomerPayment }) {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const birr = useBirr();
  const voidPayment = useVoidCustomerPayment(payment.id);
  const [action, setAction] = useState<'void' | 'allocate' | null>(null);
  const [reason, setReason] = useState('');
  const finance = permissions.includes('finance.manage');
  const readsList = finance || permissions.includes('reports.all');
  const posted = payment.status === 'posted';
  const none = t('common.none');
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to={readsList ? '/customer-payments' : '/counter'}>
          {readsList ? t('receivables.backToPayments') : t('receivables.backToCounter')}
        </Link>
        {' · '}
        <Link to={`/customer-payments/${payment.id}/receipt`}>{t('receivables.receipt')}</Link>
        {readsList && (
          <>
            {' · '}
            <Link to={`/customers/${payment.customer.id}/statement`}>{t('receivables.statement')}</Link>
          </>
        )}
      </p>
      <div className="page-head">
        <h1 id="page-title">{t('receivables.paymentTitle', { number: payment.number })}</h1>
        {finance && posted && action === null && (
          <span>
            {Money.of(payment.unallocated).isPositive() && (
              <button type="button" onClick={() => setAction('allocate')}>
                {t('receivables.allocate')}
              </button>
            )}{' '}
            <button type="button" onClick={() => setAction('void')}>
              {t('receivables.void')}
            </button>
          </span>
        )}
      </div>
      {voidPayment.error && (
        <p role="alert" className="form-error">
          {errorMessage(t, voidPayment.error)}
        </p>
      )}
      {action === 'void' && (
        <form
          className="panel"
          onSubmit={(event) => {
            event.preventDefault();
            if (reason.trim()) voidPayment.mutate({ reason: reason.trim() }, { onSuccess: () => setAction(null) });
          }}
        >
          <div className="field">
            <label htmlFor="void-reason">{t('receivables.voidReason')}</label>
            <input
              id="void-reason"
              maxLength={500}
              value={reason}
              autoFocus
              onChange={(event) => setReason(event.target.value)}
            />
            <p className="field-hint">
              {payment.shift && payment.method.kind === 'cash'
                ? t('receivables.voidDrawerHint')
                : t('receivables.voidHint')}
            </p>
          </div>
          <button type="submit" className="primary" disabled={!reason.trim() || voidPayment.isPending}>
            {t('receivables.confirmVoid')}
          </button>{' '}
          <button type="button" onClick={() => setAction(null)}>
            {t('receivables.keep')}
          </button>
        </form>
      )}
      {action === 'allocate' && <AllocatePanel payment={payment} onDone={() => setAction(null)} />}
      <dl className="details">
        <div>
          <dt>{t('receivables.status')}</dt>
          <dd>{t(`receivables.statuses.${payment.status}`)}</dd>
        </div>
        <div>
          <dt>{t('receivables.date')}</dt>
          <dd>
            <DateText value={payment.paymentDate} />
          </dd>
        </div>
        <div>
          <dt>{t('receivables.customer')}</dt>
          <dd>
            {payment.customer.name} <span className="muted">{payment.customer.code}</span>
          </dd>
        </div>
        <div>
          <dt>{t('receivables.amount')}</dt>
          <dd>
            <strong>{birr(payment.amount)}</strong>
          </dd>
        </div>
        <div>
          <dt>{t('receivables.method')}</dt>
          <dd>
            {methodName(payment.method, i18n.language)}
            {payment.shift && ` · ${t('receivables.intoShift', { number: payment.shift.number })}`}
          </dd>
        </div>
        <div>
          <dt>{t('receivables.reference')}</dt>
          <dd>{payment.reference ?? none}</dd>
        </div>
        <div>
          <dt>{t('receivables.payer')}</dt>
          <dd>{payment.payer ?? none}</dd>
        </div>
        <div>
          <dt>{t('receivables.onAccount')}</dt>
          <dd>{birr(payment.unallocated)}</dd>
        </div>
        <div>
          <dt>{t('receivables.customerBalance')}</dt>
          <dd>{birr(payment.customerBalance)}</dd>
        </div>
        <div>
          <dt>{t('receivables.notes')}</dt>
          <dd>{payment.notes ?? none}</dd>
        </div>
        <div>
          <dt>{t('receivables.recordedBy')}</dt>
          <dd>
            {payment.createdBy.name} · <DateText value={payment.createdAt} dateTime />
          </dd>
        </div>
        {payment.voidReason && (
          <div>
            <dt>{t('receivables.voidReason')}</dt>
            <dd>
              {payment.voidReason}
              {payment.voidedBy && ` · ${payment.voidedBy.name}`}
              {payment.voidDate && (
                <>
                  {' · '}
                  <DateText value={payment.voidDate} />
                </>
              )}
            </dd>
          </div>
        )}
      </dl>
      <h2>{t('receivables.allocatedTo')}</h2>
      {payment.allocations.length === 0 ? (
        <p className="muted">{t('receivables.noAllocations')}</p>
      ) : (
        <table aria-label={t('receivables.allocatedTo')}>
          <thead>
            <tr>
              <th scope="col">{t('receivables.sale')}</th>
              <th scope="col">{t('receivables.saleDate')}</th>
              <th scope="col" className="number">
                {t('receivables.amount')}
              </th>
              <th scope="col">{t('receivables.allocatedOn')}</th>
            </tr>
          </thead>
          <tbody>
            {payment.allocations.map((line) => (
              <tr key={`${line.saleId}-${line.createdAt}`}>
                <td>
                  <code>{line.saleNumber}</code>
                  {!line.counts && posted && ` · ${t('receivables.saleVoided')}`}
                </td>
                <td>
                  <DateText value={line.saleDate} />
                </td>
                <td className="number">{line.counts ? birr(line.amount) : <s>{birr(line.amount)}</s>}</td>
                <td>
                  <DateText value={line.createdAt} dateTime />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Allocate what the payment keeps on account to the customer's open sales. */
function AllocatePanel({ payment, onDone }: { payment: CustomerPayment; onDone: () => void }) {
  const { t } = useTranslation();
  const openSales = useOpenSales(payment.customer.id);
  const allocate = useAllocateCustomerPayment(payment.id);
  const [choice, setChoice] = useState<AllocationChoice>(OLDEST_FIRST);
  const [tried, setTried] = useState(false);
  const available = Money.of(payment.unallocated);
  return (
    <QueryState query={openSales}>
      {(account) => {
        const problem = allocationProblem(t, choice, account.sales, available);
        return (
          <form
            className="panel"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              setTried(true);
              if (problem) return;
              allocate.mutate({ allocations: allocationsOf(choice, account.sales) }, { onSuccess: onDone });
            }}
          >
            {allocate.error && (
              <p role="alert" className="form-error">
                {errorMessage(t, allocate.error)}
              </p>
            )}
            <AllocationFields
              sales={account.sales}
              available={available}
              choice={choice}
              onChange={setChoice}
              canChoose
            />
            {tried && problem && (
              <p role="alert" className="form-error">
                {problem}
              </p>
            )}
            <button type="submit" className="primary" disabled={allocate.isPending || account.sales.length === 0}>
              {t('receivables.confirmAllocate')}
            </button>{' '}
            <button type="button" onClick={onDone}>
              {t('receivables.cancel')}
            </button>
          </form>
        );
      }}
    </QueryState>
  );
}
