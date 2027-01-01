import { AMOUNT_PATTERN, Money, type SupplierInvoice } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import {
  Button,
  ButtonLink,
  DetailList,
  EmptyState,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { formActions, formAlert, formGrid, formPanel, sectionHeading, textLink } from '../../components/ui/styles.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { birr } from './labels.js';
import { useCreditSupplier, useSupplierInvoice, useVoidSupplierCreditNote } from './queries.js';
import { VoidForm } from './VoidForm.js';

/** One supplier invoice: what it was, what settled it, and its credit notes. */
export function SupplierInvoicePage() {
  const { id = '' } = useParams();
  const invoice = useSupplierInvoice(id);
  return <QueryState query={invoice}>{(i) => <InvoiceView invoice={i} />}</QueryState>;
}

function InvoiceView({ invoice }: { invoice: SupplierInvoice }) {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const canManage = permissions.includes('finance.manage');
  const [crediting, setCrediting] = useState(false);
  const [voidingNote, setVoidingNote] = useState<string | null>(null);
  const voidNote = useVoidSupplierCreditNote();
  const money = (amount: string) => birr(amount, i18n.language);
  const open = Money.of(invoice.open).isPositive();
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{
            to: `/payables/suppliers/${invoice.supplier.id}`,
            label: t('payables.backToAccount', { name: invoice.supplier.name }),
          }}
          title={<span id="page-title">{t('payables.invoiceTitle', { number: invoice.invoiceNo })}</span>}
          actions={
            canManage &&
            open && (
              <>
                <ButtonLink variant="primary" to={`/payables/payments/new?supplier=${invoice.supplier.id}`}>
                  {t('payables.pay')}
                </ButtonLink>
                {!crediting && <Button onClick={() => setCrediting(true)}>{t('payables.addCreditNote')}</Button>}
              </>
            )
          }
        />
        {crediting && <CreditNoteForm invoice={invoice} onDone={() => setCrediting(false)} />}
        <DetailList
          items={[
            { label: t('payables.supplier'), value: `${invoice.supplier.name} (${invoice.supplier.code})` },
            {
              label: t('payables.goodsReceipt'),
              value: (
                <Link to={`/goods-receipts/${invoice.goodsReceipt.id}`} className={textLink}>
                  {invoice.goodsReceipt.number}
                </Link>
              ),
            },
            { label: t('payables.invoiceDate'), value: <DateText value={invoice.invoiceDate} /> },
            {
              label: t('payables.dueDate'),
              value: (
                <>
                  <DateText value={invoice.dueDate} />
                  {invoice.daysOverdue > 0 && ` · ${t('payables.daysOverdue', { count: invoice.daysOverdue })}`}
                </>
              ),
            },
            { label: t('payables.subtotal'), value: money(invoice.subtotal) },
            { label: t('payables.tax'), value: money(invoice.taxAmount) },
            { label: t('payables.amount'), value: money(invoice.amount) },
            { label: t('payables.paidSettled'), value: money(invoice.paid) },
            { label: t('payables.credited'), value: money(invoice.credited) },
            {
              label: t('payables.open'),
              value: (
                <>
                  <strong className="font-semibold">{money(invoice.open)}</strong> ·{' '}
                  {t(`payables.invoiceStatuses.${invoice.status}`)}
                </>
              ),
            },
          ]}
        />

        {invoice.payments.length === 0 ? (
          <>
            <h2 className={sectionHeading}>{t('payables.paymentsOnInvoice')}</h2>
            <EmptyState message={t('payables.noPayments')} />
          </>
        ) : (
          <Table caption={t('payables.paymentsOnInvoice')}>
            <thead>
              <tr>
                <Th>{t('payables.paymentNumber')}</Th>
                <Th>{t('payables.paymentDate')}</Th>
                <Th>{t('payables.method')}</Th>
                <Th numeric>{t('payables.settled')}</Th>
                <Th numeric>{t('payables.withheld')}</Th>
                <Th>{t('payables.status')}</Th>
              </tr>
            </thead>
            <tbody>
              {invoice.payments.map((payment) => (
                <tr key={payment.id}>
                  <Td>
                    <Link to={`/payables/payments/${payment.id}`} className={textLink}>
                      {payment.number}
                    </Link>
                  </Td>
                  <Td>
                    <DateText value={payment.paymentDate} />
                  </Td>
                  <Td>{t(`payables.methods.${payment.method}`)}</Td>
                  <Td numeric>{money(payment.amount)}</Td>
                  <Td numeric>{money(payment.withholdingAmount)}</Td>
                  <Td>{t(`payables.statuses.${payment.status}`)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}

        {voidNote.error && (
          <p role="alert" className={formAlert}>
            {errorMessage(t, voidNote.error)}
          </p>
        )}
        {invoice.creditNotes.length === 0 ? (
          <>
            <h2 className={sectionHeading}>{t('payables.creditNotes')}</h2>
            <EmptyState message={t('payables.noCreditNotes')} />
          </>
        ) : (
          <Table caption={t('payables.creditNotes')}>
            <thead>
              <tr>
                <Th>{t('payables.creditNoteNumber')}</Th>
                <Th>{t('payables.noteDate')}</Th>
                <Th>{t('payables.supplierReference')}</Th>
                <Th numeric>{t('payables.amount')}</Th>
                <Th>{t('payables.reason')}</Th>
                <Th>{t('payables.status')}</Th>
                {canManage && (
                  <Th>
                    <span className="visually-hidden">{t('payables.voidCreditNote')}</span>
                  </Th>
                )}
              </tr>
            </thead>
            <tbody>
              {invoice.creditNotes.map((note) => (
                <tr key={note.id}>
                  <Td>{note.number}</Td>
                  <Td>
                    <DateText value={note.noteDate} />
                  </Td>
                  <Td>{note.supplierReference ?? t('common.none')}</Td>
                  <Td numeric>{money(note.amount)}</Td>
                  <Td>{note.voidReason ? `${note.reason} · ${note.voidReason}` : note.reason}</Td>
                  <Td>{t(`payables.statuses.${note.status}`)}</Td>
                  {canManage && (
                    <Td>
                      {note.status === 'posted' && voidingNote !== note.id && (
                        <Button onClick={() => setVoidingNote(note.id)}>{t('payables.voidCreditNote')}</Button>
                      )}
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {voidingNote && (
          <VoidForm
            busy={voidNote.isPending}
            onVoid={(reason) => voidNote.mutate({ id: voidingNote, reason }, { onSuccess: () => setVoidingNote(null) })}
            onKeep={() => setVoidingNote(null)}
          />
        )}
      </section>
    </PageContainer>
  );
}

const isAmount = (value: string) => AMOUNT_PATTERN.test(value.trim()) && !value.includes('-');

/** A credit note from the supplier, lowering this invoice by no more than is open. */
function CreditNoteForm({ invoice, onDone }: { invoice: SupplierInvoice; onDone: () => void }) {
  const { t } = useTranslation();
  const credit = useCreditSupplier();
  // One key per credit note (the form closes once it is saved): a retry returns what the first press made (#186).
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState('');
  const [tax, setTax] = useState('');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const amountError =
    !isAmount(amount) || !Money.of(amount).isPositive()
      ? t('payables.amountInvalid')
      : Money.of(invoice.open).lessThan(Money.of(amount))
        ? t('payables.moreThanOpen')
        : undefined;
  const taxError =
    tax.trim() !== '' && (!isAmount(tax) || (!amountError && Money.of(amount).lessThan(Money.of(tax))))
      ? t('payables.taxInvalid')
      : undefined;
  const reasonError = reason.trim() === '' ? t('errors.required') : undefined;
  return (
    <form
      className={formPanel}
      aria-label={t('payables.addCreditNote')}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (amountError || taxError || reasonError) return;
        credit.mutate(
          {
            idempotencyKey,
            invoiceId: invoice.id,
            amount: amount.trim(),
            taxAmount: tax.trim() || '0',
            supplierReference: reference.trim() || null,
            reason: reason.trim(),
          },
          { onSuccess: onDone },
        );
      }}
    >
      {credit.error && (
        <p role="alert" className={formAlert}>
          {errorMessage(t, credit.error)}
        </p>
      )}
      <div className={formGrid}>
        <FormField
          label={t('payables.creditAmount')}
          inputMode="decimal"
          value={amount}
          autoFocus
          error={tried ? amountError : undefined}
          onChange={(event) => setAmount(event.target.value)}
        />
        <FormField
          label={t('payables.creditTax')}
          inputMode="decimal"
          value={tax}
          error={tried ? taxError : undefined}
          onChange={(event) => setTax(event.target.value)}
        />
        <FormField
          label={t('payables.supplierReference')}
          maxLength={40}
          value={reference}
          onChange={(event) => setReference(event.target.value)}
        />
        <FormField
          label={t('payables.reason')}
          maxLength={500}
          value={reason}
          error={tried ? reasonError : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <div className={formActions}>
        <Button type="submit" variant="primary" disabled={credit.isPending}>
          {t('payables.saveCreditNote')}
        </Button>
        <Button onClick={onDone}>{t('payables.keep')}</Button>
      </div>
    </form>
  );
}
