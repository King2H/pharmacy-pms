import { AMOUNT_PATTERN, Money, type SupplierInvoice } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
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
    <section aria-labelledby="page-title">
      <p>
        <Link to={`/payables/suppliers/${invoice.supplier.id}`}>
          {t('payables.backToAccount', { name: invoice.supplier.name })}
        </Link>
      </p>
      <div className="page-head">
        <h1 id="page-title">{t('payables.invoiceTitle', { number: invoice.invoiceNo })}</h1>
        {canManage && open && (
          <div>
            <Link className="button primary" to={`/payables/payments/new?supplier=${invoice.supplier.id}`}>
              {t('payables.pay')}
            </Link>{' '}
            {!crediting && (
              <button type="button" onClick={() => setCrediting(true)}>
                {t('payables.addCreditNote')}
              </button>
            )}
          </div>
        )}
      </div>
      {crediting && <CreditNoteForm invoice={invoice} onDone={() => setCrediting(false)} />}
      <dl className="details">
        <div>
          <dt>{t('payables.supplier')}</dt>
          <dd>
            {invoice.supplier.name} ({invoice.supplier.code})
          </dd>
        </div>
        <div>
          <dt>{t('payables.goodsReceipt')}</dt>
          <dd>
            <Link to={`/goods-receipts/${invoice.goodsReceipt.id}`}>{invoice.goodsReceipt.number}</Link>
          </dd>
        </div>
        <div>
          <dt>{t('payables.invoiceDate')}</dt>
          <dd>
            <DateText value={invoice.invoiceDate} />
          </dd>
        </div>
        <div>
          <dt>{t('payables.dueDate')}</dt>
          <dd>
            <DateText value={invoice.dueDate} />
            {invoice.daysOverdue > 0 && ` · ${t('payables.daysOverdue', { count: invoice.daysOverdue })}`}
          </dd>
        </div>
        <div>
          <dt>{t('payables.subtotal')}</dt>
          <dd>{money(invoice.subtotal)}</dd>
        </div>
        <div>
          <dt>{t('payables.tax')}</dt>
          <dd>{money(invoice.taxAmount)}</dd>
        </div>
        <div>
          <dt>{t('payables.amount')}</dt>
          <dd>{money(invoice.amount)}</dd>
        </div>
        <div>
          <dt>{t('payables.paidSettled')}</dt>
          <dd>{money(invoice.paid)}</dd>
        </div>
        <div>
          <dt>{t('payables.credited')}</dt>
          <dd>{money(invoice.credited)}</dd>
        </div>
        <div>
          <dt>{t('payables.open')}</dt>
          <dd>
            <strong>{money(invoice.open)}</strong> · {t(`payables.invoiceStatuses.${invoice.status}`)}
          </dd>
        </div>
      </dl>

      <h2>{t('payables.paymentsOnInvoice')}</h2>
      {invoice.payments.length === 0 ? (
        <p className="muted">{t('payables.noPayments')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('payables.paymentNumber')}</th>
              <th scope="col">{t('payables.paymentDate')}</th>
              <th scope="col">{t('payables.method')}</th>
              <th scope="col">{t('payables.settled')}</th>
              <th scope="col">{t('payables.withheld')}</th>
              <th scope="col">{t('payables.status')}</th>
            </tr>
          </thead>
          <tbody>
            {invoice.payments.map((payment) => (
              <tr key={payment.id}>
                <td>
                  <Link to={`/payables/payments/${payment.id}`}>{payment.number}</Link>
                </td>
                <td>
                  <DateText value={payment.paymentDate} />
                </td>
                <td>{t(`payables.methods.${payment.method}`)}</td>
                <td>{money(payment.amount)}</td>
                <td>{money(payment.withholdingAmount)}</td>
                <td>{t(`payables.statuses.${payment.status}`)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>{t('payables.creditNotes')}</h2>
      {voidNote.error && (
        <p role="alert" className="form-error">
          {errorMessage(t, voidNote.error)}
        </p>
      )}
      {invoice.creditNotes.length === 0 ? (
        <p className="muted">{t('payables.noCreditNotes')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('payables.creditNoteNumber')}</th>
              <th scope="col">{t('payables.noteDate')}</th>
              <th scope="col">{t('payables.supplierReference')}</th>
              <th scope="col">{t('payables.amount')}</th>
              <th scope="col">{t('payables.reason')}</th>
              <th scope="col">{t('payables.status')}</th>
              {canManage && <th scope="col" aria-label={t('payables.voidCreditNote')} />}
            </tr>
          </thead>
          <tbody>
            {invoice.creditNotes.map((note) => (
              <tr key={note.id}>
                <td>{note.number}</td>
                <td>
                  <DateText value={note.noteDate} />
                </td>
                <td>{note.supplierReference ?? t('common.none')}</td>
                <td>{money(note.amount)}</td>
                <td>{note.voidReason ? `${note.reason} · ${note.voidReason}` : note.reason}</td>
                <td>{t(`payables.statuses.${note.status}`)}</td>
                {canManage && (
                  <td>
                    {note.status === 'posted' && voidingNote !== note.id && (
                      <button type="button" onClick={() => setVoidingNote(note.id)}>
                        {t('payables.voidCreditNote')}
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {voidingNote && (
        <VoidForm
          busy={voidNote.isPending}
          onVoid={(reason) => voidNote.mutate({ id: voidingNote, reason }, { onSuccess: () => setVoidingNote(null) })}
          onKeep={() => setVoidingNote(null)}
        />
      )}
    </section>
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
      className="panel"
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
        <p role="alert" className="form-error">
          {errorMessage(t, credit.error)}
        </p>
      )}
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
      <button type="submit" className="primary" disabled={credit.isPending}>
        {t('payables.saveCreditNote')}
      </button>{' '}
      <button type="button" onClick={onDone}>
        {t('payables.keep')}
      </button>
    </form>
  );
}
