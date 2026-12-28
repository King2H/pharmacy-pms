import { Money, type OpenSalesResponse, type PaymentMethod } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import {
  ReferenceReuseFields,
  referenceUse,
  reuseErrorMessage,
  useReferenceReuse,
} from '../../components/ReferenceReuse.js';
import { SelectField } from '../../components/SelectField.js';
import { fieldIssue } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { CustomerPicker } from '../customers/index.js';
import { usePaymentMethods } from '../finance/index.js';
import { useBirr } from '../shifts/index.js';
import {
  type AllocationChoice,
  AllocationFields,
  allocationProblem,
  allocationsOf,
  isAmount,
  OLDEST_FIRST,
} from './Allocations.js';
import { methodName } from './labels.js';
import { useOpenSales, useRecordCustomerPayment } from './queries.js';

/**
 * `/customer-payments/new?customer=` (#128): take a payment from a credit customer. Finance records any method on any
 * open day; at the counter (pos.sell) it is taken today, and cash goes into the seller's open shift. The customer is
 * found by typing, never chosen from a list of everyone, and is kept in the address so a statement can link here.
 */
export function CustomerPaymentFormPage() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const [params, setParams] = useSearchParams();
  const customerId = params.get('customer');
  const openSales = useOpenSales(customerId);
  const methods = usePaymentMethods({ status: 'active' });
  const finance = permissions.includes('finance.manage');
  const readsList = finance || permissions.includes('reports.all');
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to={readsList ? '/customer-payments' : '/counter'}>
          {readsList ? t('receivables.backToPayments') : t('receivables.backToCounter')}
        </Link>
      </p>
      <h1 id="page-title">{t('receivables.takeTitle')}</h1>
      {!finance && <p>{t('receivables.atCounter')}</p>}
      <CustomerPicker
        label={customerId ? t('receivables.otherCustomer') : t('receivables.customer')}
        onPick={(customer) => setParams({ customer: customer.id })}
      />
      {customerId && (
        <QueryState query={openSales}>
          {(account) => (
            <QueryState query={methods}>
              {({ paymentMethods }) => (
                <PaymentForm
                  key={customerId}
                  account={account}
                  methods={paymentMethods.filter((method) => method.isActive && method.kind !== 'credit')}
                  finance={finance}
                />
              )}
            </QueryState>
          )}
        </QueryState>
      )}
    </section>
  );
}

function PaymentForm({
  account,
  methods,
  finance,
}: {
  account: OpenSalesResponse;
  methods: readonly PaymentMethod[];
  finance: boolean;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const birr = useBirr();
  const record = useRecordCustomerPayment();
  const reuse = useReferenceReuse(record.error);
  const balance = Money.of(account.balance);
  const [amount, setAmount] = useState('');
  const [methodId, setMethodId] = useState(methods.find((method) => method.kind === 'cash')?.id ?? methods[0]?.id);
  const [reference, setReference] = useState('');
  const [payer, setPayer] = useState('');
  const [notes, setNotes] = useState('');
  const [intoDrawer, setIntoDrawer] = useState(false);
  const [paymentDate, setPaymentDate] = useState<string | null>(null);
  const [choice, setChoice] = useState<AllocationChoice>(OLDEST_FIRST);
  const [tried, setTried] = useState(false);
  // One key per document: sent again on a retry, it returns what the first press made (#186).
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const { customer } = account;
  const method = methods.find((m) => m.id === methodId);
  const cash = method?.kind === 'cash';
  const atCounter = !finance || (cash && intoDrawer);
  const amountError =
    !isAmount(amount) || !Money.of(amount).isPositive()
      ? t('receivables.amountInvalid')
      : balance.lessThan(Money.of(amount))
        ? t('receivables.moreThanBalance', { balance: birr(account.balance) })
        : undefined;
  const available = amountError ? Money.zero : Money.of(amount);
  const allocationError = amountError ? undefined : allocationProblem(t, choice, account.sales, available);
  const referenceMissing = method !== undefined && method.requiresReference && reference.trim() === '';
  const server = (field: string) => fieldIssue(record.error, field)?.message;

  const heading = (
    <>
      <h2>{t('receivables.customerOf', { name: customer.name, code: customer.code })}</h2>
      <dl className="details">
        <div>
          <dt>{t('receivables.balance')}</dt>
          <dd>
            <strong>{birr(account.balance)}</strong>
          </dd>
        </div>
        <div>
          <dt>{t('receivables.onAccount')}</dt>
          <dd>{birr(account.onAccount)}</dd>
        </div>
        <div>
          <dt>{t('receivables.terms')}</dt>
          <dd>{t('receivables.termsDays', { count: customer.paymentTermsDays })}</dd>
        </div>
      </dl>
      <p>
        <Link to={`/customers/${customer.id}/statement`}>{t('receivables.statement')}</Link>
      </p>
    </>
  );
  if (!balance.isPositive()) {
    return (
      <>
        {heading}
        <p className="muted">{t('receivables.nothingOwed')}</p>
      </>
    );
  }
  return (
    <>
      {heading}
      <form
        noValidate
        className="product-form"
        onSubmit={(event) => {
          event.preventDefault();
          setTried(true);
          if (amountError || allocationError || referenceMissing || !method || !reuse.complete) return;
          record.mutate(
            {
              idempotencyKey,
              customerId: customer.id,
              methodId: method.id,
              amount: amount.trim(),
              reference: cash ? null : reference.trim() || null,
              payer: payer.trim() || null,
              notes: notes.trim() || null,
              intoDrawer: cash && (intoDrawer || !finance),
              paymentDate: atCounter ? null : paymentDate,
              allocations: allocationsOf(choice, account.sales),
              ...reuse.input(),
            },
            { onSuccess: (payment) => void navigate(`/customer-payments/${payment.id}`) },
          );
        }}
      >
        {record.error && !referenceUse(record.error) && (
          <p role="alert" className="form-error">
            {reuseErrorMessage(t, record.error)}
          </p>
        )}
        <FormField
          label={t('receivables.amount')}
          hint={t('receivables.amountHint', { balance: birr(account.balance) })}
          inputMode="decimal"
          value={amount}
          error={tried ? amountError : server('amount')}
          onChange={(event) => setAmount(event.target.value)}
        />
        <p>
          <button type="button" onClick={() => setAmount(balance.toFixed())}>
            {t('receivables.payAll')}
          </button>
        </p>
        <SelectField
          label={t('receivables.method')}
          value={methodId ?? ''}
          onChange={(event) => setMethodId(event.target.value)}
        >
          {methods.map((m) => (
            <option key={m.id} value={m.id}>
              {methodName(m, i18n.language)}
            </option>
          ))}
        </SelectField>
        {cash ? (
          finance && (
            <label>
              <input type="checkbox" checked={intoDrawer} onChange={(event) => setIntoDrawer(event.target.checked)} />{' '}
              {t('receivables.intoDrawer')}
            </label>
          )
        ) : (
          <>
            <FormField
              label={method?.requiresReference ? t('receivables.reference') : t('receivables.referenceOptional')}
              hint={t('receivables.referenceHint')}
              maxLength={80}
              value={reference}
              error={tried && referenceMissing ? t('receivables.referenceNeeded') : server('reference')}
              onChange={(event) => setReference(event.target.value)}
            />
            <ReferenceReuseFields reuse={reuse} checked={tried} />
          </>
        )}
        <FormField
          label={t('receivables.payerOptional')}
          hint={t('receivables.payerHint')}
          maxLength={120}
          value={payer}
          error={server('payer')}
          onChange={(event) => setPayer(event.target.value)}
        />
        {!atCounter && (
          <DateField label={t('receivables.dateOptional')} value={paymentDate} onChange={setPaymentDate} />
        )}
        <AllocationFields
          sales={account.sales}
          available={available}
          choice={choice}
          onChange={setChoice}
          canChoose={finance}
        />
        {tried && allocationError && (
          <p role="alert" className="form-error">
            {allocationError}
          </p>
        )}
        <div className="field">
          <label htmlFor="payment-notes">{t('receivables.notes')}</label>
          <textarea
            id="payment-notes"
            rows={2}
            maxLength={2000}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
        <button type="submit" className="primary" disabled={record.isPending}>
          {t('receivables.take')}
        </button>
      </form>
    </>
  );
}
