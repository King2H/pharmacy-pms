import { Money, type CustomerPayment } from '@pms/shared';
import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import {
  Button,
  DetailList,
  EmptyState,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import {
  fieldHint,
  fieldLabel,
  fieldStack,
  formAlert,
  formPanel,
  sectionHeading,
  textLink,
} from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        {/* The way back, and this payment's other documents, in one line above the title. */}
        <p className="mt-0 mb-2 flex flex-wrap items-center gap-x-1 text-body">
          <Link
            to={readsList ? '/customer-payments' : '/counter'}
            className={`inline-flex min-h-control items-center gap-1 ${textLink}`}
          >
            <ArrowLeft aria-hidden="true" size={18} />
            <span>{readsList ? t('receivables.backToPayments') : t('receivables.backToCounter')}</span>
          </Link>
          {' · '}
          <Link to={`/customer-payments/${payment.id}/receipt`} className={textLink}>
            {t('receivables.receipt')}
          </Link>
          {readsList && (
            <>
              {' · '}
              <Link to={`/customers/${payment.customer.id}/statement`} className={textLink}>
                {t('receivables.statement')}
              </Link>
            </>
          )}
        </p>
        <PageHeader
          title={<span id="page-title">{t('receivables.paymentTitle', { number: payment.number })}</span>}
          actions={
            finance &&
            posted &&
            action === null && (
              <>
                {Money.of(payment.unallocated).isPositive() && (
                  <Button onClick={() => setAction('allocate')}>{t('receivables.allocate')}</Button>
                )}
                <Button onClick={() => setAction('void')}>{t('receivables.void')}</Button>
              </>
            )
          }
        />
        {voidPayment.error && (
          <p role="alert" className={formAlert}>
            {errorMessage(t, voidPayment.error)}
          </p>
        )}
        {action === 'void' && (
          <form
            className={formPanel}
            onSubmit={(event) => {
              event.preventDefault();
              if (reason.trim()) voidPayment.mutate({ reason: reason.trim() }, { onSuccess: () => setAction(null) });
            }}
          >
            <div className={`${fieldStack} mb-4 max-w-xl`}>
              <label htmlFor="void-reason" className={fieldLabel}>
                {t('receivables.voidReason')}
              </label>
              <Input
                id="void-reason"
                maxLength={500}
                value={reason}
                autoFocus
                onChange={(event) => setReason(event.target.value)}
              />
              <p className={fieldHint}>
                {payment.shift && payment.method.kind === 'cash'
                  ? t('receivables.voidDrawerHint')
                  : t('receivables.voidHint')}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="danger" disabled={!reason.trim() || voidPayment.isPending}>
                {t('receivables.confirmVoid')}
              </Button>
              <Button onClick={() => setAction(null)}>{t('receivables.keep')}</Button>
            </div>
          </form>
        )}
        {action === 'allocate' && <AllocatePanel payment={payment} onDone={() => setAction(null)} />}
        <DetailList
          items={[
            { label: t('receivables.status'), value: t(`receivables.statuses.${payment.status}`) },
            { label: t('receivables.date'), value: <DateText value={payment.paymentDate} /> },
            {
              label: t('receivables.customer'),
              value: (
                <>
                  {payment.customer.name} <span className="text-text-muted">{payment.customer.code}</span>
                </>
              ),
            },
            {
              label: t('receivables.amount'),
              value: <strong className="font-semibold">{birr(payment.amount)}</strong>,
            },
            {
              label: t('receivables.method'),
              value: (
                <>
                  {methodName(payment.method, i18n.language)}
                  {payment.shift && ` · ${t('receivables.intoShift', { number: payment.shift.number })}`}
                </>
              ),
            },
            { label: t('receivables.reference'), value: payment.reference ?? none },
            { label: t('receivables.payer'), value: payment.payer ?? none },
            { label: t('receivables.onAccount'), value: birr(payment.unallocated) },
            { label: t('receivables.customerBalance'), value: birr(payment.customerBalance) },
            { label: t('receivables.notes'), value: payment.notes ?? none },
            {
              label: t('receivables.recordedBy'),
              value: (
                <>
                  {payment.createdBy.name} · <DateText value={payment.createdAt} dateTime />
                </>
              ),
            },
            payment.voidReason
              ? {
                  label: t('receivables.voidReason'),
                  value: (
                    <>
                      {payment.voidReason}
                      {payment.voidedBy && ` · ${payment.voidedBy.name}`}
                      {payment.voidDate && (
                        <>
                          {' · '}
                          <DateText value={payment.voidDate} />
                        </>
                      )}
                    </>
                  ),
                }
              : null,
          ]}
        />
        {payment.allocations.length === 0 ? (
          <>
            <h2 className={sectionHeading}>{t('receivables.allocatedTo')}</h2>
            <EmptyState message={t('receivables.noAllocations')} />
          </>
        ) : (
          <Table caption={t('receivables.allocatedTo')}>
            <thead>
              <tr>
                <Th>{t('receivables.sale')}</Th>
                <Th>{t('receivables.saleDate')}</Th>
                <Th numeric>{t('receivables.amount')}</Th>
                <Th>{t('receivables.allocatedOn')}</Th>
              </tr>
            </thead>
            <tbody>
              {payment.allocations.map((line) => (
                <tr key={`${line.saleId}-${line.createdAt}`}>
                  <Td>
                    <code>{line.saleNumber}</code>
                    {!line.counts && posted && ` · ${t('receivables.saleVoided')}`}
                  </Td>
                  <Td>
                    <DateText value={line.saleDate} />
                  </Td>
                  <Td numeric>{line.counts ? birr(line.amount) : <s>{birr(line.amount)}</s>}</Td>
                  <Td>
                    <DateText value={line.createdAt} dateTime />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </section>
    </PageContainer>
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
            className={formPanel}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              setTried(true);
              if (problem) return;
              allocate.mutate({ allocations: allocationsOf(choice, account.sales) }, { onSuccess: onDone });
            }}
          >
            {allocate.error && (
              <p role="alert" className={formAlert}>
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
              <p role="alert" className={formAlert}>
                {problem}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="primary" disabled={allocate.isPending || account.sales.length === 0}>
                {t('receivables.confirmAllocate')}
              </Button>
              <Button onClick={onDone}>{t('receivables.cancel')}</Button>
            </div>
          </form>
        );
      }}
    </QueryState>
  );
}
