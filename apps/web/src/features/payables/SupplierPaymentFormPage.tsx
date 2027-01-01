import {
  AMOUNT_PATTERN,
  Money,
  SUPPLIER_PAYMENT_METHODS,
  type SupplierPaymentMethod,
  type SupplierInvoiceSummary,
  withholdingOn,
  type WithholdingRule,
} from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import {
  Button,
  Checkbox,
  DetailList,
  EmptyState,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Textarea,
  Th,
} from '../../components/ui/index.js';
import {
  fieldError,
  fieldLabel,
  fieldStack,
  focusRing,
  formAlert,
  formGrid,
  formPanel,
} from '../../components/ui/styles.js';
import { ApiError } from '../../lib/api.js';
import {
  ReferenceReuseFields,
  referenceUse,
  reuseErrorMessage,
  useReferenceReuse,
} from '../../components/ReferenceReuse.js';
import { SupplierPicker, useSupplier, type PickedSupplier } from '../suppliers/index.js';
import { birr } from './labels.js';
import { usePayables, usePaySupplier, useSupplierInvoices } from './queries.js';

const isAmount = (value: string) => AMOUNT_PATTERN.test(value.trim()) && !value.includes('-');

/**
 * Pay a supplier (#54): choose its unpaid invoices and how much of each to settle. With withholding switched on, the
 * form shows what is withheld and what is left to pay, worked out as the API will.
 */
export function SupplierPaymentFormPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const supplierId = params.get('supplier') ?? '';
  // The supplier is kept in the address (the payables list links here); its name comes from the server.
  const [picked, setPicked] = useState<PickedSupplier | null>(null);
  const supplier = useSupplier(supplierId !== '' && picked?.id !== supplierId ? supplierId : undefined);
  const payables = usePayables({});
  const invoices = useSupplierInvoices({ supplierId, status: 'unpaid', pageSize: 200 }, supplierId !== '');
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/payables', label: t('payables.backToPayables') }}
          title={<span id="page-title">{t('payables.payTitle')}</span>}
        />
        <div className="mb-6 max-w-xl">
          <SupplierPicker
            label={t('payables.supplier')}
            status="all"
            value={[picked, supplier.data].find((s) => s && s.id === supplierId) ?? null}
            onChange={(chosen) => {
              setPicked(chosen);
              setParams(chosen ? { supplier: chosen.id } : {});
            }}
          />
        </div>
        {supplierId !== '' && (
          <QueryState query={invoices}>
            {({ invoices: list }) =>
              list.length === 0 ? (
                <EmptyState message={t('payables.noUnpaid')} />
              ) : (
                <PaymentForm
                  key={supplierId}
                  supplierId={supplierId}
                  invoices={list}
                  rule={payables.data?.withholding.enabled ? payables.data.withholding : null}
                />
              )
            }
          </QueryState>
        )}
      </section>
    </PageContainer>
  );
}

interface Row {
  selected: boolean;
  amount: string;
}

function PaymentForm({
  supplierId,
  invoices,
  rule,
}: {
  supplierId: string;
  invoices: readonly SupplierInvoiceSummary[];
  rule: WithholdingRule | null;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const pay = usePaySupplier();
  // One key per document: sent again on a retry, it returns what the first press made (#186).
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(invoices.map((invoice) => [invoice.id, { selected: false, amount: invoice.open }])),
  );
  const [withhold, setWithhold] = useState(true);
  const [method, setMethod] = useState<SupplierPaymentMethod>('bank_transfer');
  const [reference, setReference] = useState('');
  const [paymentDate, setPaymentDate] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [tried, setTried] = useState(false);
  const money = (amount: string | Money) => birr(amount, i18n.language);

  const rowError = (invoice: SupplierInvoiceSummary): string | undefined => {
    const row = rows[invoice.id] as Row;
    if (!row.selected) return undefined;
    if (!isAmount(row.amount) || !Money.of(row.amount).isPositive()) return t('payables.amountInvalid');
    if (Money.of(invoice.open).lessThan(Money.of(row.amount))) return t('payables.moreThanOpen');
    return undefined;
  };
  const chosen = invoices.filter((invoice) => rows[invoice.id]?.selected && !rowError(invoice));
  const withheldOn = (invoice: SupplierInvoiceSummary) =>
    rule && withhold ? withholdingOn((rows[invoice.id] as Row).amount, invoice, rule) : Money.zero;
  const settled = Money.sum(chosen.map((invoice) => Money.of((rows[invoice.id] as Row).amount)));
  const withheld = Money.sum(chosen.map(withheldOn));
  const invalid = invoices.some((invoice) => rowError(invoice) !== undefined);
  // Every payment but cash is matched to the bank or the cheque book by its reference (#122).
  const referenceMissing = method !== 'cash' && reference.trim() === '';
  const reuse = useReferenceReuse(pay.error);
  const update = (id: string, change: Partial<Row>) =>
    setRows((current) => ({ ...current, [id]: { ...(current[id] as Row), ...change } }));

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (invalid || chosen.length === 0 || referenceMissing || !reuse.complete) return;
        pay.mutate(
          {
            idempotencyKey,
            supplierId,
            paymentDate,
            method,
            reference: reference.trim() || null,
            ...reuse.input(),
            notes: notes.trim() || null,
            withhold: rule !== null && withhold,
            allocations: chosen.map((invoice) => ({
              invoiceId: invoice.id,
              amount: (rows[invoice.id] as Row).amount.trim(),
            })),
          },
          { onSuccess: (payment) => void navigate(`/payables/payments/${payment.id}`) },
        );
      }}
    >
      {pay.error && !referenceUse(pay.error) && (
        <p role="alert" className={formAlert}>
          {pay.error instanceof ApiError && pay.error.code === 'INVOICE_BALANCE_EXCEEDED'
            ? t('payables.balanceChanged')
            : reuseErrorMessage(t, pay.error)}
        </p>
      )}
      <Table label={t('payables.unpaidInvoices')}>
        <thead>
          <tr>
            <Th>{t('payables.settleIt')}</Th>
            <Th>{t('payables.invoiceNo')}</Th>
            <Th>{t('payables.dueDate')}</Th>
            <Th numeric>{t('payables.open')}</Th>
            <Th>{t('payables.toSettle')}</Th>
            {rule && <Th numeric>{t('payables.withheld')}</Th>}
          </tr>
        </thead>
        <tbody>
          {invoices.map((invoice) => {
            const row = rows[invoice.id] as Row;
            const error = rowError(invoice);
            return (
              <tr key={invoice.id}>
                <Td>
                  <input
                    type="checkbox"
                    className={`m-0 size-5 cursor-pointer p-0 accent-primary ${focusRing}`}
                    aria-label={t('payables.settleInvoice', { number: invoice.invoiceNo })}
                    checked={row.selected}
                    onChange={(event) => update(invoice.id, { selected: event.target.checked })}
                  />
                </Td>
                <Td>{invoice.invoiceNo}</Td>
                <Td>
                  <DateText value={invoice.dueDate} />
                  {invoice.daysOverdue > 0 && ` · ${t('payables.daysOverdue', { count: invoice.daysOverdue })}`}
                </Td>
                <Td numeric>{money(invoice.open)}</Td>
                <Td>
                  <div className="flex w-40 flex-col gap-1">
                    <Input
                      inputMode="decimal"
                      aria-label={t('payables.amountFor', { number: invoice.invoiceNo })}
                      aria-invalid={error ? true : undefined}
                      disabled={!row.selected}
                      value={row.amount}
                      onChange={(event) => update(invoice.id, { amount: event.target.value })}
                    />
                    {error && <p className={fieldError}>{error}</p>}
                  </div>
                </Td>
                {rule && <Td numeric>{row.selected && !error ? money(withheldOn(invoice)) : ''}</Td>}
              </tr>
            );
          })}
        </tbody>
      </Table>
      {tried && chosen.length === 0 && !invalid && (
        <p role="alert" className={formAlert}>
          {t('payables.chooseInvoices')}
        </p>
      )}
      <div className={formPanel}>
        {rule && (
          <div className="mb-4">
            <Checkbox
              label={t('payables.withhold', { rate: rule.ratePercent, threshold: money(rule.threshold) })}
              checked={withhold}
              onChange={(event) => setWithhold(event.target.checked)}
            />
          </div>
        )}
        <div className={formGrid}>
          <SelectField
            label={t('payables.method')}
            value={method}
            onChange={(event) => setMethod(event.target.value as SupplierPaymentMethod)}
          >
            {SUPPLIER_PAYMENT_METHODS.map((value) => (
              <option key={value} value={value}>
                {t(`payables.methods.${value}`)}
              </option>
            ))}
          </SelectField>
          <FormField
            label={t('payables.reference')}
            hint={t('payables.referenceHint')}
            maxLength={60}
            value={reference}
            error={tried && referenceMissing ? t('payables.referenceNeeded') : undefined}
            onChange={(event) => setReference(event.target.value)}
          />
        </div>
        <ReferenceReuseFields reuse={reuse} checked={tried} />
        {/* Day, month, year and Today sit on one line: one grid column is too narrow for them. */}
        <div className="mt-4">
          <DateField label={t('payables.paymentDateOptional')} value={paymentDate} onChange={setPaymentDate} />
        </div>
        <div className={`${fieldStack} mt-4`}>
          <label htmlFor="payment-notes" className={fieldLabel}>
            {t('payables.notes')}
          </label>
          <Textarea
            id="payment-notes"
            rows={2}
            maxLength={2000}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
      </div>
      <DetailList
        label={t('payables.summary')}
        items={[
          { label: t('payables.settled'), value: money(settled) },
          { label: t('payables.withheld'), value: money(withheld) },
          {
            label: t('payables.toPay'),
            value: <strong className="font-semibold">{money(settled.minus(withheld))}</strong>,
          },
        ]}
      />
      <Button type="submit" variant="primary" disabled={pay.isPending}>
        {t('payables.recordPayment')}
      </Button>
    </form>
  );
}
