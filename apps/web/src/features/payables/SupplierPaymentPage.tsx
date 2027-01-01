import type { SupplierPayment } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { Button, DetailList, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { formAlert, textLink } from '../../components/ui/styles.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { birr } from './labels.js';
import { useSupplierPayment, useVoidSupplierPayment } from './queries.js';
import { VoidForm } from './VoidForm.js';

/** One payment to a supplier and the invoices it settled. */
export function SupplierPaymentPage() {
  const { id = '' } = useParams();
  const payment = useSupplierPayment(id);
  return <QueryState query={payment}>{(p) => <PaymentView payment={p} />}</QueryState>;
}

function PaymentView({ payment }: { payment: SupplierPayment }) {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const voidPayment = useVoidSupplierPayment(payment.id);
  const [voiding, setVoiding] = useState(false);
  const none = t('common.none');
  const money = (amount: string) => birr(amount, i18n.language);
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/payables/payments', label: t('payables.backToPayments') }}
          title={<span id="page-title">{t('payables.paymentTitle', { number: payment.number })}</span>}
          actions={
            permissions.includes('finance.manage') &&
            payment.status === 'posted' &&
            !voiding && <Button onClick={() => setVoiding(true)}>{t('payables.voidPayment')}</Button>
          }
        />
        {voidPayment.error && (
          <p role="alert" className={formAlert}>
            {errorMessage(t, voidPayment.error)}
          </p>
        )}
        {voiding && (
          <VoidForm
            busy={voidPayment.isPending}
            onVoid={(reason) => voidPayment.mutate({ reason }, { onSuccess: () => setVoiding(false) })}
            onKeep={() => setVoiding(false)}
          />
        )}
        <DetailList
          items={[
            { label: t('payables.status'), value: t(`payables.statuses.${payment.status}`) },
            {
              label: t('payables.supplier'),
              value: (
                <>
                  <Link to={`/payables/suppliers/${payment.supplier.id}`} className={textLink}>
                    {payment.supplier.name}
                  </Link>{' '}
                  ({payment.supplier.code})
                </>
              ),
            },
            { label: t('payables.paymentDate'), value: <DateText value={payment.paymentDate} /> },
            { label: t('payables.method'), value: t(`payables.methods.${payment.method}`) },
            { label: t('payables.reference'), value: payment.reference ?? none },
            { label: t('payables.settled'), value: money(payment.amount) },
            {
              label: t('payables.withheld'),
              value: (
                <>
                  {money(payment.withholdingAmount)}
                  {payment.withholdingRate && ` (${payment.withholdingRate}%)`}
                </>
              ),
            },
            {
              label: t('payables.paid'),
              value: <strong className="font-semibold">{money(payment.paidAmount)}</strong>,
            },
            { label: t('payables.recordedBy'), value: payment.createdBy ?? none },
            { label: t('payables.notes'), value: payment.notes ?? none },
            payment.voidReason ? { label: t('payables.voidReason'), value: payment.voidReason } : null,
          ]}
        />
        <Table caption={t('payables.invoicesSettled')}>
          <thead>
            <tr>
              <Th>{t('payables.invoiceNo')}</Th>
              <Th>{t('payables.dueDate')}</Th>
              <Th numeric>{t('payables.settled')}</Th>
              <Th numeric>{t('payables.withheld')}</Th>
            </tr>
          </thead>
          <tbody>
            {payment.allocations.map((allocation) => (
              <tr key={allocation.invoiceId}>
                <Td>
                  <Link to={`/payables/invoices/${allocation.invoiceId}`} className={textLink}>
                    {allocation.invoiceNo}
                  </Link>
                </Td>
                <Td>
                  <DateText value={allocation.dueDate} />
                </Td>
                <Td numeric>{money(allocation.amount)}</Td>
                <Td numeric>{money(allocation.withholdingAmount)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </section>
    </PageContainer>
  );
}
