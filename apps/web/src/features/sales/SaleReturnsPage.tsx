import { Money, type PaymentMethod, type Sale, type SaleReturn } from '@pms/shared';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import {
  ReferenceReuseFields,
  referenceUse,
  reuseErrorMessage,
  useReferenceReuse,
} from '../../components/ReferenceReuse.js';
import { useSignedIn } from '../auth/index.js';
import { unitName } from '../catalogue/index.js';
import { usePaymentMethods } from '../finance/index.js';
import { useBirr } from '../shifts/index.js';
import { ApprovalFields, approvalInput, approvalIssues, noApproval } from '../../components/ApprovalFields.js';
import { useReturnSale, useSaleByNumber, useVoidSale } from './queries.js';
import { Button, Input, PageContainer, PageHeader, Select, Table, Td, Th } from '../../components/ui/index.js';
import {
  fieldLabel,
  fieldStack,
  focusRing,
  formAlert,
  formPanel,
  sectionHeading,
  textLink,
} from '../../components/ui/styles.js';

/**
 * `/sale-returns`: correct a sale after it was made (#92, Phase 1 §5.8, G16). The sale is found by its number, typed
 * or scanned from the receipt's barcode, never picked from a list. With `pos.void`, a sale is voided while its shift is
 * open, with a reason, and approval above the branch's limit. With `pos.return`, lines are taken back, at most what
 * is left of each, with a reason and one refund method; the stock goes to Quarantine unless a pharmacist puts sealed,
 * in-date packs back on the shelf. Both are documents of their own: the sale never changes.
 */
export function SaleReturnsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const number = params.get('sale') ?? '';
  const [typed, setTyped] = useState(number);
  const sale = useSaleByNumber(number);

  const find = (event: FormEvent) => {
    event.preventDefault();
    setParams(typed.trim() ? { sale: typed.trim().toUpperCase() } : {});
  };
  const notFound = sale.error instanceof ApiError && sale.error.code === 'NOT_FOUND';

  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('saleReturns.title')}</span>} />
        <form role="search" className="mb-6 flex flex-wrap items-end gap-3" onSubmit={find}>
          <div className={`${fieldStack} min-w-0 grow basis-60 sm:max-w-sm`}>
            <label htmlFor="return-sale-number" className={fieldLabel}>
              {t('saleReturns.number')}
            </label>
            <Input
              id="return-sale-number"
              autoFocus
              autoComplete="off"
              value={typed}
              placeholder={t('saleReturns.numberHint')}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
          <Button type="submit">{t('saleReturns.find')}</Button>
        </form>
        {number === '' ? (
          <p className="m-0 text-body text-text-muted">{t('saleReturns.start')}</p>
        ) : notFound ? (
          <p role="alert" className={formAlert}>
            {t('saleReturns.notFound', { number })}
          </p>
        ) : (
          <QueryState query={sale}>{(found) => <SaleCorrections key={found.id} sale={found} />}</QueryState>
        )}
      </section>
    </PageContainer>
  );
}

const left = (line: Sale['lines'][number]) => line.quantity - line.returned;

function SaleCorrections({ sale }: { sale: Sale }) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const { permissions } = useSignedIn();
  const returnable = !sale.voided && sale.lines.some((line) => left(line) > 0);
  return (
    <>
      <section aria-labelledby="sale-title" className="mb-6">
        <h2 id="sale-title" className={sectionHeading}>
          {t('saleReturns.sale', { number: sale.number })}
        </h2>
        <p className="mt-0 mb-4 text-body text-text">
          <DateText value={sale.createdAt} dateTime /> · {sale.soldBy.name} · {birr(sale.total)} ·{' '}
          <Link to={`/sales/${sale.id}/receipt`} className={textLink}>
            {t('saleReturns.receipt')}
          </Link>
        </p>
        {sale.voided && (
          <p role="status" className="mt-0 mb-4 text-body font-semibold text-danger">
            {t('saleReturns.voided', { number: sale.voided.number, name: sale.voided.voidedBy.name })}{' '}
            {sale.voided.reason}
          </p>
        )}
        <Table label={t('saleReturns.lines')}>
          <thead>
            <tr>
              <Th>#</Th>
              <Th>{t('saleReturns.product')}</Th>
              <Th>{t('saleReturns.sold')}</Th>
              <Th>{t('saleReturns.returned')}</Th>
              <Th>{t('saleReturns.lineTotal')}</Th>
            </tr>
          </thead>
          <tbody>
            {sale.lines.map((line) => (
              <tr key={line.lineNo}>
                <Td>{line.lineNo}</Td>
                <Td>{line.product.brandName}</Td>
                <Td>
                  {line.quantity} {unitName(line.unit, i18n.language)}
                </Td>
                <Td>{line.returned}</Td>
                <Td>{birr(line.lineTotal)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
        {sale.returns.length > 0 && (
          <>
            <h3 className="mt-0 mb-2 text-body font-semibold text-text">{t('saleReturns.earlier')}</h3>
            <ul className="m-0 pl-5 text-body text-text">
              {sale.returns.map((r) => (
                <li key={r.id}>
                  {r.number} · <DateText value={r.createdAt} dateTime /> · {birr(r.total)}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {permissions.includes('pos.return') && returnable && (
        <ReturnForm sale={sale} canRestock={permissions.includes('rx.dispense')} />
      )}
      {permissions.includes('pos.void') && !sale.voided && sale.returns.length === 0 && <VoidForm sale={sale} />}
    </>
  );
}

function VoidForm({ sale }: { sale: Sale }) {
  const { t } = useTranslation();
  const birr = useBirr();
  const voiding = useVoidSale();
  const [reason, setReason] = useState('');
  const [approval, setApproval] = useState(noApproval);
  const [checked, setChecked] = useState(false);
  const error = voiding.error instanceof ApiError ? voiding.error : null;
  const approving = error?.code === 'APPROVAL_REQUIRED' || error?.code === 'APPROVAL_FAILED';
  const reasonShort = reason.trim().length < 3;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setChecked(true);
    if (reasonShort || (approving && Object.values(approvalIssues(approval)).some(Boolean))) return;
    voiding.mutate({
      id: sale.id,
      body: { reason: reason.trim(), ...(approving ? { approval: approvalInput(approval) } : {}) },
    });
  };
  const refusal = (() => {
    if (!error) return null;
    if (error.code === 'SALE_NOT_VOIDABLE') return t(`saleReturns.notVoidable.${String(error.details.reason)}`);
    if (error.code === 'APPROVAL_FAILED')
      return t(`counter.refused.${String(error.details.reason)}`, errorMessage(t, error));
    if (error.code === 'APPROVAL_REQUIRED') return null;
    return errorMessage(t, error);
  })();

  return (
    <form
      aria-labelledby="void-title"
      className={`${formPanel} flex max-w-2xl flex-col gap-4`}
      onSubmit={submit}
      noValidate
    >
      <h2 id="void-title" className="m-0 text-section font-semibold text-text">
        {t('saleReturns.voidTitle')}
      </h2>
      <p className="m-0 text-body text-text-muted">{t('saleReturns.voidExplain')}</p>
      <div className={fieldStack}>
        <label htmlFor="void-reason" className={fieldLabel}>
          {t('saleReturns.voidReason')}
        </label>
        <Input
          id="void-reason"
          value={reason}
          maxLength={200}
          aria-invalid={checked && reasonShort}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      {approving && (
        <ApprovalFields
          title={t('saleReturns.voidApprovalTitle')}
          explain={t('saleReturns.voidApprovalExplain', {
            total: birr(sale.total),
            limit: error?.details.limit ? birr(String(error.details.limit)) : '—',
          })}
          approval={approval}
          onChange={setApproval}
          checked={checked}
        />
      )}
      {refusal && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {refusal}
        </p>
      )}
      <div>
        <Button type="submit" variant="danger" disabled={voiding.isPending}>
          {t('saleReturns.void', { number: sale.number })}
        </Button>
      </div>
    </form>
  );
}

const methodName = (method: Pick<PaymentMethod, 'nameEn' | 'nameAm'>, language: string) =>
  language === 'am' && method.nameAm ? method.nameAm : method.nameEn;

function ReturnForm({ sale, canRestock }: { sale: Sale; canRestock: boolean }) {
  const { t } = useTranslation();
  const methods = usePaymentMethods({ status: 'active' });
  return (
    <QueryState query={methods}>
      {({ paymentMethods }) => (
        <ReturnLines
          sale={sale}
          canRestock={canRestock}
          methods={paymentMethods.filter((method) => method.isActive && method.kind !== 'credit')}
          title={t('saleReturns.returnTitle')}
        />
      )}
    </QueryState>
  );
}

function ReturnLines({
  sale,
  canRestock,
  methods,
  title,
}: {
  sale: Sale;
  canRestock: boolean;
  methods: PaymentMethod[];
  title: string;
}) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const returning = useReturnSale();
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [quantities, setQuantities] = useState<Record<number, string>>({});
  const [restock, setRestock] = useState<Record<number, boolean>>({});
  const [reason, setReason] = useState('');
  const [methodId, setMethodId] = useState(methods.find((method) => method.kind === 'cash')?.id ?? '');
  const [reference, setReference] = useState('');
  const [checked, setChecked] = useState(false);
  const [done, setDone] = useState<SaleReturn | null>(null);
  const method = methods.find((m) => m.id === methodId);
  const reuse = useReferenceReuse(returning.error);

  const chosen = sale.lines
    .map((line) => ({ line, quantity: Number(quantities[line.lineNo] ?? '0') }))
    .filter(({ quantity }) => quantity !== 0);
  const issues = {
    quantities: chosen.some(
      ({ line, quantity }) => !Number.isInteger(quantity) || quantity < 0 || quantity > left(line),
    ),
    none: chosen.length === 0,
    reason: reason.trim().length < 3,
    method: !method,
    reference: Boolean(method?.requiresReference) && reference.trim() === '',
  };
  // What the refund comes to is the server's to say (each line's share, rounding); this is the lines' share before it.
  const estimate = issues.quantities
    ? null
    : Money.sum(chosen.map(({ line, quantity }) => Money.of(line.lineTotal).times(quantity).dividedBy(line.quantity)));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setChecked(true);
    if (Object.values(issues).some(Boolean) || !reuse.complete || returning.isPending) return;
    returning.mutate(
      {
        idempotencyKey: key,
        saleId: sale.id,
        reason: reason.trim(),
        refund: { methodId, reference: method?.requiresReference ? reference.trim() || null : null },
        ...reuse.input(),
        lines: chosen.map(({ line, quantity }) => ({
          lineNo: line.lineNo,
          quantity,
          restock: canRestock && Boolean(restock[line.lineNo]),
        })),
      },
      {
        onSuccess: (made) => {
          setDone(made);
          setKey(crypto.randomUUID());
          setQuantities({});
          setRestock({});
          setReason('');
          setReference('');
          reuse.reset();
          setChecked(false);
        },
      },
    );
  };
  // The server's words are English: its objections are named here, in the user's language.
  const refusal = fieldIssue(returning.error, 'restock')
    ? t('saleReturns.notRestockable')
    : fieldIssue(returning.error, 'quantity')
      ? t('saleReturns.tooMany')
      : fieldIssue(returning.error, 'reference')
        ? t('saleReturns.referenceNeeded')
        : returning.error && !referenceUse(returning.error)
          ? reuseErrorMessage(t, returning.error)
          : null;

  return (
    <form
      aria-labelledby="return-title"
      className={`${formPanel} flex max-w-3xl flex-col gap-4`}
      onSubmit={submit}
      noValidate
    >
      <h2 id="return-title" className="m-0 text-section font-semibold text-text">
        {title}
      </h2>
      {done && (
        <p role="status" className="m-0 text-body font-medium text-success">
          {t('saleReturns.done', {
            number: done.number,
            total: birr(done.total),
            method: methodName(done.refund.method, i18n.language),
          })}
        </p>
      )}
      <Table label={t('saleReturns.returnLines')}>
        <thead>
          <tr>
            <Th>{t('saleReturns.product')}</Th>
            <Th>{t('saleReturns.left')}</Th>
            <Th>{t('saleReturns.quantity')}</Th>
            {canRestock && <Th>{t('saleReturns.restock')}</Th>}
          </tr>
        </thead>
        <tbody>
          {sale.lines.map((line) => {
            const name = `${line.product.brandName} (${unitName(line.unit, i18n.language)})`;
            const typed = quantities[line.lineNo] ?? '';
            const count = Number(typed || '0');
            const invalid = checked && (!Number.isInteger(count) || count < 0 || count > left(line));
            return (
              <tr key={line.lineNo}>
                <Td>{name}</Td>
                <Td>{left(line)}</Td>
                <Td>
                  <div className="w-24">
                    <Input
                      type="number"
                      min={0}
                      max={left(line)}
                      disabled={left(line) === 0}
                      aria-label={t('saleReturns.quantityOf', { name })}
                      aria-invalid={invalid}
                      value={typed}
                      onChange={(event) => setQuantities({ ...quantities, [line.lineNo]: event.target.value })}
                    />
                  </div>
                </Td>
                {canRestock && (
                  <Td>
                    <input
                      type="checkbox"
                      className={`m-0 size-5 shrink-0 cursor-pointer p-0 accent-primary disabled:cursor-not-allowed ${focusRing}`}
                      disabled={left(line) === 0}
                      aria-label={t('saleReturns.restockOf', { name })}
                      checked={Boolean(restock[line.lineNo])}
                      onChange={(event) => setRestock({ ...restock, [line.lineNo]: event.target.checked })}
                    />
                  </Td>
                )}
              </tr>
            );
          })}
        </tbody>
      </Table>
      <p className="m-0 text-body text-text-muted">
        {t(canRestock ? 'saleReturns.restockExplain' : 'saleReturns.quarantineExplain')}
      </p>
      {checked && issues.none && (
        <p role="alert" className="m-0 text-body font-medium text-danger">
          {t('saleReturns.chooseLines')}
        </p>
      )}
      {checked && issues.quantities && (
        <p role="alert" className="m-0 text-body font-medium text-danger">
          {t('saleReturns.tooMany')}
        </p>
      )}
      <div className={fieldStack}>
        <label htmlFor="return-reason" className={fieldLabel}>
          {t('saleReturns.reason')}
        </label>
        <Input
          id="return-reason"
          value={reason}
          maxLength={200}
          aria-invalid={checked && issues.reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <div className={fieldStack}>
        <label htmlFor="return-method" className={fieldLabel}>
          {t('saleReturns.refundMethod')}
        </label>
        <Select id="return-method" value={methodId} onChange={(event) => setMethodId(event.target.value)}>
          {methods.map((m) => (
            <option key={m.id} value={m.id}>
              {methodName(m, i18n.language)}
            </option>
          ))}
        </Select>
      </div>
      {method?.requiresReference && (
        <div className={fieldStack}>
          <label htmlFor="return-reference" className={fieldLabel}>
            {t('saleReturns.reference')}
          </label>
          <Input
            id="return-reference"
            value={reference}
            maxLength={80}
            aria-invalid={checked && issues.reference}
            onChange={(event) => setReference(event.target.value)}
          />
        </div>
      )}
      <ReferenceReuseFields reuse={reuse} checked={checked} />
      {estimate && chosen.length > 0 && (
        <p className="m-0 text-body text-text-muted">
          {t('saleReturns.estimate', { total: birr(estimate.toFixed()) })}
        </p>
      )}
      {refusal && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {refusal}
        </p>
      )}
      <div>
        <Button type="submit" disabled={returning.isPending}>
          {t('saleReturns.return')}
        </Button>
      </div>
    </form>
  );
}
