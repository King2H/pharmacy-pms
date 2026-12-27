import {
  discountPercent,
  Money,
  type CounterProduct,
  type Customer,
  type DispensingOrder,
  type HeldSale,
  type PaymentMethod,
  type PrescriptionSummary,
  type Sale,
  UNREFERENCED_PAYMENT_METHOD_KINDS,
} from '@pms/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ReferenceReuseFields, referenceUse, useReferenceReuse } from '../../components/ReferenceReuse.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { ProductPicker, unitName, type PickedProduct } from '../catalogue/index.js';
import { CustomerPicker, useCustomerCredit } from '../customers/index.js';
import { usePaymentMethods } from '../finance/index.js';
import { AllergyCheckFields, allergyCheckOf, emptyAllergyCheck } from '../patients/index.js';
import { PrescriptionPicker, prescriptionKeys, usePrescription } from '../prescriptions/index.js';
import { useBirr, useCurrentShift } from '../shifts/index.js';
import {
  addProduct,
  amountOf,
  baseQuantity,
  cartTotals,
  changeFor,
  discountIssues,
  dispensing,
  holdRequest,
  needsApproval,
  parseDiscount,
  paymentAmounts,
  paymentIssues,
  recalledCart,
  remaining,
  stockLeft,
  type CartLine,
  type PaymentRow,
} from './cart.js';
import {
  ApprovalFields,
  approvalInput,
  approvalIssues,
  noApproval,
  verificationInput,
  verificationIssues,
} from '../../components/ApprovalFields.js';
import { DispensingOrderPicker } from './DispensingOrderPicker.js';
import { DispensingPanel } from './DispensingPanel.js';
import { HeldSales } from './HeldSales.js';
import {
  counterProductQuery,
  dispensingOrderQuery,
  useCompleteSale,
  useCounterSettings,
  useHoldSale,
  useLateEntry,
  usePayOrder,
  useRecallSale,
} from './queries.js';

/**
 * `/counter`: ring up a sale and take payment (#88, Phase 1 §5.2), keyboard first. F2 finds a product (a scanned
 * barcode or a typed code adds it at once), F3 and F4 change the last line's quantity and unit, F6 its discount, F7
 * the sale's discount ("5%" or an amount in birr), F8 goes to the payment and Enter completes; F9 prints the receipt
 * of the sale just made (#90). F10 holds the sale with an optional note and F1 lists the branch's held sales to recall
 * one (#91): a held sale reserves nothing, so a recalled one is priced and checked again. A discount above the
 * seller's limit (#89) shows the approval prompt: another user types their username, PIN or password and why. Each
 * sale has its own idempotency key, kept until the sale is made, so a double press or a retry after a timeout cannot
 * sell twice. Selling needs an open shift. Paying part or all on credit (#93) asks for the credit customer, found by a
 * search box, and shows what they may still take; the server checks the limit again inside the sale.
 *
 * A prescription or controlled medicine is sold only by dispensing a prescription (#112): F5 finds it (open or
 * partly dispensed, by number, serial number, patient or prescriber), the patient's allergies are shown, and each
 * line is given from the item that prescribes its product (the brand, or any brand of the generic) while the item
 * has enough left. A seller who is not a pharmacist allowed to dispense it has a pharmacist type their username and
 * PIN or password to verify it. Only someone who may read prescriptions (patients.view) finds them here.
 *
 * Where the counter works in two steps (#113), a prescription is dispensed through a dispensing order, prepared and
 * verified elsewhere: here F5 finds an order to pay (or `?order=` brings one from its page), whose lines are taken as
 * they were verified. Only the sale's own discount and the payment are entered; payment completes the sale.
 *
 * `/late-entries` is the same counter for the paper slips written while the server was down (#164): each slip is
 * rung up as it reads, with its number and the date and time written on it, and goes into the enterer's open shift.
 * Nothing is held or dispensed there: a late entry dispenses no prescription.
 */
export function CounterPage({ late = false }: { late?: boolean }) {
  const { t } = useTranslation();
  const current = useCurrentShift();
  return (
    <section aria-labelledby="page-title" className="counter">
      <h1 id="page-title">{t(late ? 'lateEntry.title' : 'counter.title')}</h1>
      {late && (
        <p className="muted">
          {t('lateEntry.explain')} <Link to="/paper-slips">{t('lateEntry.printSlips')}</Link>
        </p>
      )}
      <QueryState query={current}>
        {({ shift }) =>
          shift ? (
            <CounterData shiftNumber={shift.number} drawer={shift.drawer.name} late={late} />
          ) : (
            <p role="alert">
              {t('counter.noShift')} <Link to="/shift">{t('nav.myShift')}</Link>
            </p>
          )
        }
      </QueryState>
    </section>
  );
}

function CounterData({ shiftNumber, drawer, late }: { shiftNumber: string; drawer: string; late: boolean }) {
  const { t } = useTranslation();
  const settings = useCounterSettings();
  const methods = usePaymentMethods({ status: 'active' });
  return (
    <>
      <p className="muted">{t('counter.shift', { number: shiftNumber, drawer })}</p>
      <QueryState query={settings}>
        {({ cashRounding, counterMode, discountLimitPercent }) => (
          <QueryState query={methods}>
            {({ paymentMethods: list }) => (
              <Counter
                cashRounding={cashRounding}
                twoSteps={!late && counterMode === 'two_step'}
                late={late}
                discountLimit={discountLimitPercent}
                methods={list.filter((method) => method.isActive)}
              />
            )}
          </QueryState>
        )}
      </QueryState>
    </>
  );
}

const rowFor = (method: PaymentMethod): PaymentRow => ({ method, amount: '', reference: '', payer: '', tendered: '' });

function Counter({
  cashRounding,
  twoSteps,
  late,
  discountLimit,
  methods,
}: {
  cashRounding: string | null;
  twoSteps: boolean;
  late: boolean;
  discountLimit: string | null;
  methods: PaymentMethod[];
}) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const client = useQueryClient();
  const completeSale = useCompleteSale();
  const payOrder = usePayOrder();
  const holdSale = useHoldSale();
  const enterLate = useLateEntry();
  const recall = useRecallSale();
  const navigate = useNavigate();
  const cash = methods.find((method) => method.kind === 'cash');
  const startRows = () => (cash ? [rowFor(cash)] : []);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [lines, setLines] = useState<CartLine[]>([]);
  const [rows, setRows] = useState<PaymentRow[]>(startRows);
  const [saleDiscount, setSaleDiscount] = useState('');
  const [approval, setApproval] = useState(noApproval);
  const [notice, setNotice] = useState<string | null>(null);
  const [done, setDone] = useState<Sale | null>(null);
  const [checked, setChecked] = useState(false);
  const [holding, setHolding] = useState(false);
  const [note, setNote] = useState('');
  const [showHeld, setShowHeld] = useState(false);
  const [heldNotice, setHeldNotice] = useState<string | null>(null);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [picked, setPicked] = useState<PrescriptionSummary | null>(null);
  const [verifier, setVerifier] = useState(noApproval);
  const [allergy, setAllergy] = useState(emptyAllergyCheck);
  const [paying, setPaying] = useState<DispensingOrder | null>(null);
  // A paper slip (#164): its number, and the day and time written on it (Addis Ababa, 24-hour clock).
  const [slip, setSlip] = useState('');
  const [slipDay, setSlipDay] = useState<string | null>(null);
  const [slipTime, setSlipTime] = useState('');
  const [entered, setEntered] = useState<{ slip: string; sale: Sale } | null>(null);
  const [params, setParams] = useSearchParams();
  const orderParam = params.get('order');
  // Whichever is sending: the sale rung up, or the payment of a dispensing order.
  const complete = late ? enterLate : paying ? payOrder : completeSale;
  const session = useSignedIn();
  const prescription = usePrescription(picked?.id);
  const prescriptionRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const quantityRef = useRef<HTMLInputElement>(null);
  const unitRef = useRef<HTMLSelectElement>(null);
  const payRef = useRef<HTMLInputElement>(null);
  const discountRef = useRef<HTMLInputElement>(null);
  const saleDiscountRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);
  const heldSearchRef = useRef<HTMLInputElement>(null);
  const hasLines = lines.length > 0;
  const canHold = hasLines && !paying && !late;

  const receiptOf = done ? `/sales/${done.id}/receipt` : null;
  useEffect(() => {
    if (!receiptOf) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'F9') return;
      event.preventDefault();
      void navigate(`${receiptOf}?print=1`);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [receiptOf, navigate]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = {
        F2: searchRef,
        F3: quantityRef,
        F5: prescriptionRef,
        F4: unitRef,
        F6: discountRef,
        F7: saleDiscountRef,
        F8: payRef,
      }[event.key];
      if (!target) return;
      event.preventDefault();
      target.current?.focus();
      if (target.current instanceof HTMLInputElement) target.current.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'F10' && canHold) {
        event.preventDefault();
        setHolding(true);
        setShowHeld(false);
        noteRef.current?.focus();
      } else if (event.key === 'F1' && !late) {
        event.preventDefault();
        setShowHeld(true);
        setHolding(false);
        heldSearchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canHold, late]);

  const name = (entry: { nameEn: string; nameAm: string | null }) => unitName(entry, i18n.language);
  const paysCash = rows.some((row) => row.method.kind === 'cash');
  const totals = cartTotals(lines, paysCash ? cashRounding : null, saleDiscount);
  const amounts = paymentAmounts(rows, totals.total);
  const issues = paymentIssues(rows, totals.total);
  const discounts = discountIssues(lines, saleDiscount, totals);
  const left = remaining(rows, totals.total);
  const paysCredit = rows.some((row) => row.method.kind === 'credit');
  const credit = useCustomerCredit(paysCredit && customer ? customer.id : null);
  const onCredit = Money.sum(
    rows.flatMap((row, index) => (row.method.kind === 'credit' && amounts[index] ? [amounts[index]] : [])),
  );
  const creditIssue = !paysCredit
    ? null
    : !customer
      ? 'customer'
      : credit.data && onCredit.greaterThan(Money.of(credit.data.available))
        ? 'creditLimit'
        : null;
  const canDispense =
    !late && (['patients.view', 'patients.manage'] as const).some((code) => session.permissions.includes(code));
  const occurredAt = slipDay && /^([01]\d|2[0-3]):[0-5]\d$/.test(slipTime) ? `${slipDay}T${slipTime}:00+03:00` : null;
  const slipIssue = !late
    ? null
    : !slip.trim()
      ? 'slip'
      : !occurredAt
        ? 'time'
        : new Date(occurredAt) > new Date()
          ? 'future'
          : null;
  const items = picked ? (prescription.data?.items ?? []) : [];
  // An order's lines were linked when it was prepared and verified: they are taken as they are.
  const links = paying ? lines.map(() => ({ item: null, issue: null })) : dispensing(lines, items);
  const dispenses = picked !== null && links.some((link) => link.item !== null);
  const verifyWith: 'rx.controlled' | 'rx.dispense' = lines.some((line) => line.product.productClass === 'controlled')
    ? 'rx.controlled'
    : 'rx.dispense';
  const reuse = useReferenceReuse(complete.error);
  const reuseAsked = referenceUse(complete.error) !== null;
  const askedToVerify = complete.error instanceof ApiError && complete.error.code === 'VERIFICATION_REQUIRED';
  const verifying = dispenses && (!session.permissions.includes(verifyWith) || askedToVerify);
  // The allergy check (#160), on every line of the sale, by the rule the server applies.
  const record = dispenses ? prescription.data?.patient.allergyRecord : undefined;
  const allergyProducts = lines.map((line) => ({
    productId: line.product.id,
    brandName: line.product.brandName,
    genericId: line.product.genericId,
  }));
  const allergyCheck = record ? allergyCheckOf(record, allergyProducts, allergy) : null;
  const readyToDispense =
    links.every((link) => link.issue === null) &&
    (!dispenses || allergyCheck?.complete === true) &&
    (!picked || prescription.data !== undefined) &&
    (!verifying || !Object.values(verificationIssues(verifier)).some(Boolean));
  // The server asks too when the seller's limit changed since the counter read it.
  const asked = complete.error instanceof ApiError && complete.error.code === 'APPROVAL_REQUIRED';
  const approving = needsApproval(totals, discountLimit) || (asked && totals.discountTotal.isPositive());
  const ready =
    lines.length > 0 &&
    rows.length > 0 &&
    left.isZero() &&
    issues.every((issue) => issue === null) &&
    !discounts.sale &&
    creditIssue === null &&
    !discounts.lines.some(Boolean) &&
    readyToDispense &&
    (!approving || !Object.values(approvalIssues(approval)).some(Boolean)) &&
    reuse.complete &&
    slipIssue === null;
  const refusedKey =
    reuse.asked && !approving && !verifying
      ? 'referenceReuse.refused'
      : verifying && !approving
        ? 'counter.rx.refused'
        : 'counter.refused';
  const refusal =
    complete.error instanceof ApiError && complete.error.code === 'APPROVAL_FAILED'
      ? String(complete.error.details.reason ?? '')
      : null;

  const pick = async (picked: PickedProduct, unitId: string | null) => {
    setNotice(null);
    try {
      const product = await client.fetchQuery(counterProductQuery(picked.id));
      const next = addProduct(lines, product, unitId);
      if (!next) setNotice(t('counter.noPrice', { name: product.brandName }));
      else {
        setLines(next);
        setDone(null);
      }
    } catch (error) {
      setNotice(errorMessage(t, error));
    }
  };
  const updateLine = (index: number, change: Partial<CartLine>) =>
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...change } : line)));
  const updateRow = (index: number, change: Partial<PaymentRow>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...change } : row)));

  const submit = () => {
    setChecked(true);
    if (!ready || complete.isPending) return;
    const discountOf = (text: string) => {
      const discount = parseDiscount(text);
      return discount && discount !== 'invalid' ? { discount } : {};
    };
    const payments = rows.map((row, index) => ({
      methodId: row.method.id,
      amount: (amounts[index] as Money).toFixed(),
      reference: row.reference.trim() || null,
      ...(row.payer.trim() ? { payer: row.payer.trim() } : {}),
      tendered: row.method.kind === 'cash' ? (amountOf(row.tendered)?.toFixed() ?? null) : null,
    }));
    const onSuccess = (sale: Sale) => {
      if (sale.dispensing) void client.invalidateQueries({ queryKey: prescriptionKeys.all });
      clearSale();
      setDone(sale);
    };
    if (late && occurredAt) {
      const lateEntry = { occurredAt, paperSlip: slip.trim() };
      enterLate.mutate(
        {
          idempotencyKey: key,
          ...discountOf(saleDiscount),
          ...(approving ? { approval: approvalInput(approval) } : {}),
          ...reuse.input(),
          ...(paysCredit && customer ? { customerId: customer.id } : {}),
          lines: lines.map((line) => ({ unitId: line.unitId, quantity: line.quantity, ...discountOf(line.discount) })),
          payments,
          lateEntry,
        },
        {
          onSuccess: (sale) => {
            clearSale();
            // The next slip is usually from the same day: the day stays, the number and time are typed anew.
            setSlip('');
            setSlipTime('');
            setEntered({ slip: lateEntry.paperSlip, sale });
          },
        },
      );
      return;
    }
    if (paying) {
      payOrder.mutate(
        {
          id: paying.id,
          body: {
            idempotencyKey: key,
            ...discountOf(saleDiscount),
            ...(approving ? { approval: approvalInput(approval) } : {}),
            ...reuse.input(),
            ...(paysCredit && customer ? { customerId: customer.id } : {}),
            payments,
          },
        },
        { onSuccess },
      );
      return;
    }
    completeSale.mutate(
      {
        idempotencyKey: key,
        ...discountOf(saleDiscount),
        ...(approving ? { approval: approvalInput(approval) } : {}),
        ...reuse.input(),
        ...(paysCredit && customer ? { customerId: customer.id } : {}),
        ...(dispenses && picked ? { prescriptionId: picked.id } : {}),
        ...(verifying ? { verification: verificationInput(verifier) } : {}),
        ...(dispenses && allergyCheck?.input ? { allergyCheck: allergyCheck.input } : {}),
        lines: lines.map((line, index) => ({
          unitId: line.unitId,
          quantity: line.quantity,
          ...discountOf(line.discount),
          ...(dispenses && links[index]?.item ? { prescriptionItemId: links[index].item.id } : {}),
        })),
        payments,
      },
      {
        onSuccess,
        // The allergy record changed meanwhile: it is read again, and the pharmacist confirms it again.
        onError: (error) => {
          if (error instanceof ApiError && error.code === 'ALLERGY_CHECK_REQUIRED') void prescription.refetch();
        },
      },
    );
  };
  /** A fresh sale: what was rung up was sold or held. */
  function clearSale() {
    setLines([]);
    setRows(startRows());
    setSaleDiscount('');
    setCustomer(null);
    setPicked(null);
    setPaying(null);
    setVerifier(noApproval);
    setAllergy(emptyAllergyCheck);
    setApproval(noApproval);
    reuse.reset();
    setChecked(false);
    setKey(crypto.randomUUID());
    setDone(null);
    setNotice(null);
    setHeldNotice(null);
    completeSale.reset();
    payOrder.reset();
    enterLate.reset();
    setEntered(null);
    searchRef.current?.focus();
  }

  /** Takes a dispensing order to pay (#113): its lines as verified, priced and checked for stock now. */
  const loadOrder = async (order: DispensingOrder) => {
    const payable = order.status === 'verified' || (order.status === 'open' && order.prescription === null);
    if (!payable) {
      setNotice(t(`counter.order.notPayable.${order.status}`, { number: order.number }));
      return;
    }
    const ids = [...new Set(order.lines.map((line) => line.product.id))];
    const products = new Map<string, CounterProduct | null>(
      await Promise.all(
        ids.map(async (id) => [id, await client.fetchQuery(counterProductQuery(id)).catch(() => null)] as const),
      ),
    );
    const cart = recalledCart(order, products);
    clearSale();
    if (cart.dropped.length > 0) {
      setNotice(t('counter.order.dropped', { number: order.number, products: cart.dropped.join(', ') }));
      return;
    }
    setLines(cart.lines);
    setPaying(order);
    payRef.current?.focus();
  };
  const takeOrder = (orderId: string) =>
    client.fetchQuery(dispensingOrderQuery(orderId)).then(loadOrder, (error: unknown) => {
      setNotice(errorMessage(t, error));
    });
  // An order brought from its page (`?order=`) is taken once, and the address cleared. The address changes only
  // once the router commits, after more renders: without the ref each of them would take the order again, and a late
  // answer would put a paid order back on the counter.
  const takenParam = useRef<string | null>(null);
  useEffect(() => {
    if (!orderParam || takenParam.current === orderParam) return;
    takenParam.current = orderParam;
    setParams({}, { replace: true });
    void takeOrder(orderParam);
  });

  const hold = () => {
    const request = holdRequest(lines, saleDiscount, note);
    if (!request) {
      setNotice(t('counter.issues.discount'));
      return;
    }
    holdSale.mutate(request, {
      onSuccess: (held) => {
        clearSale();
        setHolding(false);
        setNote('');
        setHeldNotice(t('counter.heldDone', { name: held.note || t('held.noNote') }));
      },
    });
  };

  const recallSale = (held: HeldSale) =>
    recall.mutate(held.id, {
      onSuccess: async (recalled) => {
        const ids = [...new Set(recalled.lines.map((line) => line.product.id))];
        const products = new Map<string, CounterProduct | null>(
          await Promise.all(
            ids.map(async (id) => [id, await client.fetchQuery(counterProductQuery(id)).catch(() => null)] as const),
          ),
        );
        const cart = recalledCart(recalled, products);
        clearSale();
        setLines(cart.lines);
        setSaleDiscount(cart.saleDiscount);
        setShowHeld(false);
        setHeldNotice(t('counter.recalled', { name: recalled.note || t('held.noNote') }));
        if (cart.dropped.length > 0) setNotice(t('counter.dropped', { products: cart.dropped.join(', ') }));
      },
    });

  const backToSearch = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    searchRef.current?.focus();
  };
  const last = lines.length - 1;

  return (
    <>
      <p className="muted" role="note" aria-label={t('counter.keysLabel')}>
        {t(late ? 'lateEntry.keys' : 'counter.keys')}
      </p>
      {heldNotice && (
        <p role="status" className="notice">
          {heldNotice}
        </p>
      )}
      {done && (
        <p role="status" className="notice">
          {t('counter.done', { number: done.number, total: birr(done.total), change: birr(done.change) })}{' '}
          <Link to={`/sales/${done.id}/receipt?print=1`}>{t('counter.printReceipt')}</Link>
        </p>
      )}
      {entered && (
        <p role="status" className="notice">
          {t('lateEntry.done', {
            slip: entered.slip,
            number: entered.sale.number,
            total: birr(entered.sale.total),
            day: entered.sale.businessDate,
          })}{' '}
          <Link to={`/sales/${entered.sale.id}/receipt`}>{t('lateEntry.receipt')}</Link>
        </p>
      )}
      {late && (
        <fieldset className="paper-slip">
          <legend>{t('lateEntry.slip')}</legend>
          <label>
            {t('lateEntry.slipNumber')}
            <input
              value={slip}
              maxLength={40}
              autoComplete="off"
              aria-invalid={checked && slipIssue === 'slip'}
              onChange={(event) => setSlip(event.target.value)}
            />
          </label>
          <DateField label={t('lateEntry.day')} value={slipDay} onChange={setSlipDay} />
          <label>
            {t('lateEntry.time')}
            <input
              value={slipTime}
              inputMode="numeric"
              placeholder="14:30"
              maxLength={5}
              aria-invalid={checked && (slipIssue === 'time' || slipIssue === 'future')}
              onChange={(event) => setSlipTime(event.target.value.trim())}
            />
          </label>
          {checked && slipIssue && (
            <p role="alert" className="form-error">
              {t(`lateEntry.issues.${slipIssue}`)}
            </p>
          )}
        </fieldset>
      )}
      {!late && (
        <div className="actions">
          <button
            type="button"
            disabled={!canHold}
            onClick={() => {
              setHolding(true);
              setShowHeld(false);
            }}
          >
            {t('counter.hold')}
          </button>
          <button type="button" onClick={() => setShowHeld((open) => !open)} aria-expanded={showHeld}>
            {t('counter.heldSales')}
          </button>
        </div>
      )}
      {holding && canHold && (
        <form
          className="hold-form"
          aria-labelledby="hold-title"
          onSubmit={(event) => {
            event.preventDefault();
            hold();
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            setHolding(false);
            searchRef.current?.focus();
          }}
        >
          <h2 id="hold-title">{t('counter.holdTitle')}</h2>
          <label>
            {t('counter.holdNote')}
            <input
              ref={noteRef}
              autoFocus
              maxLength={80}
              value={note}
              placeholder={t('counter.holdNoteHint')}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          {holdSale.error && (
            <p role="alert" className="form-error">
              {errorMessage(t, holdSale.error)}
            </p>
          )}
          <button type="submit" disabled={holdSale.isPending}>
            {t('counter.holdConfirm')}
          </button>
          <button type="button" onClick={() => setHolding(false)}>
            {t('counter.holdCancel')}
          </button>
        </form>
      )}
      {showHeld && (
        <>
          {recall.error && (
            <p role="alert" className="form-error">
              {errorMessage(t, recall.error)}
            </p>
          )}
          <HeldSales
            searchRef={heldSearchRef}
            canRecall={!hasLines && !paying}
            recalling={recall.isPending}
            onRecall={recallSale}
            onClose={() => {
              setShowHeld(false);
              searchRef.current?.focus();
            }}
          />
        </>
      )}
      {twoSteps && (
        <section className="dispensing" aria-label={t('counter.order.title')}>
          {paying ? (
            <p role="status" className="notice">
              {t(paying.prescription ? 'counter.order.paying' : 'counter.order.payingPlain', {
                number: paying.number,
                prescription: paying.prescription?.number,
                pharmacist: paying.verifiedBy?.name,
              })}{' '}
              <button type="button" onClick={clearSale}>
                {t('counter.order.putBack')}
              </button>
            </p>
          ) : (
            <DispensingOrderPicker
              label={t('counter.order.find')}
              onPick={(order) => void takeOrder(order.id)}
              inputRef={prescriptionRef}
            />
          )}
        </section>
      )}
      {canDispense && !twoSteps && (
        <section className="dispensing" aria-label={t('counter.rx.title')}>
          <PrescriptionPicker
            label={t('counter.rx.find')}
            value={picked}
            onChange={(next) => {
              setPicked(next);
              setVerifier(noApproval);
              if (next) searchRef.current?.focus();
            }}
            inputRef={prescriptionRef}
          />
          {picked && (
            <QueryState query={prescription}>
              {(loaded) => (
                <DispensingPanel
                  prescription={loaded}
                  onSale={(itemId) =>
                    lines.reduce(
                      (sum, line, index) => (links[index]?.item?.id === itemId ? sum + baseQuantity(line) : sum),
                      0,
                    )
                  }
                />
              )}
            </QueryState>
          )}
        </section>
      )}
      {!paying && (
        <ProductPicker onPick={(product, unitId) => void pick(product, unitId)} inputRef={searchRef} autoFocus />
      )}
      {notice && (
        <p role="alert" className="form-error">
          {notice}
        </p>
      )}

      {lines.length === 0 ? (
        <p className="muted">{t('counter.empty')}</p>
      ) : (
        <div className="scroll-x">
          <table aria-label={t('counter.lines')}>
            <thead>
              <tr>
                <th scope="col">{t('counter.product')}</th>
                <th scope="col">{t('counter.unit')}</th>
                <th scope="col">{t('counter.quantity')}</th>
                <th scope="col">{t('counter.price')}</th>
                <th scope="col">{t('counter.discount')}</th>
                <th scope="col">{t('counter.lineTotal')}</th>
                <th scope="col">{t('counter.stockLeft')}</th>
                <th scope="col">{t('counter.nearestExpiry')}</th>
                <th scope="col">
                  <span className="visually-hidden">{t('counter.remove')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const unit = line.product.units.find((u) => u.id === line.unitId);
                const leftOver = stockLeft(lines, line);
                const product = line.product.brandName;
                return (
                  <tr key={`${line.product.id}-${line.unitId}`}>
                    <th scope="row">
                      {product}{' '}
                      {line.product.productClass !== 'otc' && (
                        <span className="badge urgent">{t(`counter.classes.${line.product.productClass}`)}</span>
                      )}
                      {dispenses && links[index]?.item && links[index].issue === null && (
                        <span className="muted"> {t('counter.rx.fromItem', { line: links[index].item.lineNo })}</span>
                      )}
                      {paying?.lines[index]?.prescriptionItem && (
                        <span className="muted">
                          {' '}
                          {t('counter.rx.fromItem', { line: paying.lines[index].prescriptionItem.lineNo })}
                        </span>
                      )}
                      {links[index]?.issue && (
                        <span className="form-error" role="alert">
                          {' '}
                          {t(`counter.rx.issues.${links[index].issue}`)}
                        </span>
                      )}
                    </th>
                    <td>
                      <select
                        aria-label={t('counter.unitOf', { product })}
                        ref={index === last ? unitRef : undefined}
                        value={line.unitId}
                        disabled={paying !== null}
                        onChange={(event) => updateLine(index, { unitId: event.target.value })}
                        onKeyDown={backToSearch}
                      >
                        {line.product.units.map((option) => (
                          <option key={option.id} value={option.id}>
                            {name(option)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        aria-label={t('counter.quantityOf', { product })}
                        ref={index === last ? quantityRef : undefined}
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        value={line.quantity}
                        disabled={paying !== null}
                        onChange={(event) => {
                          const quantity = Number(event.target.value);
                          if (Number.isInteger(quantity) && quantity >= 1) updateLine(index, { quantity });
                        }}
                        onKeyDown={backToSearch}
                      />
                    </td>
                    <td>{unit ? birr(unit.price) : ''}</td>
                    <td>
                      <input
                        aria-label={t('counter.discountOf', { product })}
                        ref={index === last ? discountRef : undefined}
                        className="discount"
                        value={line.discount}
                        disabled={paying !== null}
                        placeholder={t('counter.discountHint')}
                        aria-invalid={discounts.lines[index]}
                        onChange={(event) => updateLine(index, { discount: event.target.value })}
                        onKeyDown={backToSearch}
                      />
                    </td>
                    <td>{birr(totals.lines[index]?.lineTotal.toFixed() ?? '0')}</td>
                    <td className={leftOver < 0 ? 'form-error' : undefined}>
                      {leftOver < 0
                        ? t('counter.short', { count: -leftOver })
                        : t('counter.baseUnits', { count: leftOver })}
                    </td>
                    <td>{line.product.nearestExpiry ? <DateText value={line.product.nearestExpiry} /> : '—'}</td>
                    <td>
                      <button
                        type="button"
                        disabled={paying !== null}
                        onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                        aria-label={t('counter.removeLine', { product })}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <label className="sale-discount">
        {t('counter.saleDiscount')}
        <input
          ref={saleDiscountRef}
          className="discount"
          value={saleDiscount}
          placeholder={t('counter.discountHint')}
          aria-invalid={discounts.sale}
          onChange={(event) => setSaleDiscount(event.target.value)}
          onKeyDown={backToSearch}
        />
      </label>
      {(discounts.sale || discounts.lines.some(Boolean)) && (
        <p role="alert" className="form-error">
          {t('counter.issues.discount')}
        </p>
      )}

      <dl className="details totals" aria-label={t('counter.totals')}>
        {totals.discountTotal.isPositive() && (
          <>
            <dt>{t('counter.gross')}</dt>
            <dd>{birr(totals.gross.toFixed())}</dd>
            <dt>{t('counter.discountTotal', { percent: discountPercent(totals) })}</dt>
            <dd>{birr(totals.discountTotal.negate().toFixed())}</dd>
          </>
        )}
        {!totals.rounding.isZero() && (
          <>
            <dt>{t('counter.subtotal')}</dt>
            <dd>{birr(totals.subtotal.toFixed())}</dd>
            <dt>{t('counter.rounding')}</dt>
            <dd>{birr(totals.rounding.toFixed())}</dd>
          </>
        )}
        <dt>{t('counter.total')}</dt>
        <dd>
          <strong>{birr(totals.total.toFixed())}</strong>
        </dd>
      </dl>

      <form
        className="product-form"
        noValidate
        aria-labelledby="pay-title"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <h2 id="pay-title">{t('counter.payTitle')}</h2>
        {rows.map((row, index) => {
          const method = name(row.method as PaymentMethod);
          const issue = checked ? issues[index] : null;
          const change = row.method.kind === 'cash' ? changeFor(row, amounts[index] ?? null) : null;
          return (
            <fieldset key={row.method.id} className="payment">
              <legend>{method}</legend>
              <label>
                {t('counter.amount')}
                <input
                  inputMode="decimal"
                  ref={index === 0 && row.method.kind !== 'cash' ? payRef : undefined}
                  value={row.amount}
                  placeholder={rows.length === 1 ? totals.total.toFixed() : ''}
                  aria-invalid={issue === 'amount'}
                  onChange={(event) => updateRow(index, { amount: event.target.value })}
                />
              </label>
              {row.method.requiresReference && (
                <label>
                  {t('counter.reference')}
                  <input
                    value={row.reference}
                    aria-invalid={issue === 'reference'}
                    onChange={(event) => updateRow(index, { reference: event.target.value })}
                  />
                </label>
              )}
              {!UNREFERENCED_PAYMENT_METHOD_KINDS.includes(row.method.kind) && (
                <label>
                  {t('counter.payer')}
                  <input
                    value={row.payer}
                    maxLength={60}
                    autoComplete="off"
                    onChange={(event) => updateRow(index, { payer: event.target.value })}
                  />
                </label>
              )}
              {row.method.kind === 'cash' && (
                <>
                  <label>
                    {t('counter.tendered')}
                    <input
                      inputMode="decimal"
                      ref={payRef}
                      value={row.tendered}
                      aria-invalid={issue === 'tendered'}
                      onChange={(event) => updateRow(index, { tendered: event.target.value })}
                    />
                  </label>
                  <p role="status">{t('counter.change', { amount: birr(change?.toFixed() ?? '0') })}</p>
                </>
              )}
              {row.method.kind === 'credit' &&
                (customer ? (
                  <div className="credit-customer">
                    <p>
                      {t('counter.creditCustomer', { name: customer.name, code: customer.code })}{' '}
                      <button type="button" onClick={() => setCustomer(null)}>
                        {t('counter.changeCustomer')}
                      </button>
                    </p>
                    {credit.data && (
                      <p role="status">
                        {t('counter.creditState', {
                          balance: birr(credit.data.balance),
                          limit: birr(credit.data.creditLimit),
                          available: birr(credit.data.available),
                        })}
                      </p>
                    )}
                  </div>
                ) : (
                  <CustomerPicker label={t('counter.findCustomer')} onPick={setCustomer} />
                ))}
              {issue && (
                <p role="alert" className="form-error">
                  {t(`counter.issues.${issue}`)}
                </p>
              )}
              {row.method.kind === 'credit' && checked && creditIssue && (
                <p role="alert" className="form-error">
                  {t(`counter.issues.${creditIssue}`, {
                    available: birr(credit.data?.available ?? '0'),
                  })}
                </p>
              )}
              {rows.length > 1 && (
                <button
                  type="button"
                  onClick={() => setRows((current) => current.filter((_, i) => i !== index))}
                  aria-label={t('counter.removePayment', { method })}
                >
                  ×
                </button>
              )}
            </fieldset>
          );
        })}
        <div className="actions">
          {methods
            .filter((method) => !rows.some((row) => row.method.id === method.id))
            .map((method) => (
              <button type="button" key={method.id} onClick={() => setRows((current) => [...current, rowFor(method)])}>
                {t('counter.addPayment', { method: name(method) })}
              </button>
            ))}
        </div>
        {record && prescription.data && (
          <AllergyCheckFields
            record={record}
            patientId={prescription.data.patient.id}
            products={allergyProducts}
            value={allergy}
            onChange={setAllergy}
            checked={checked}
          />
        )}
        {verifying && (
          <ApprovalFields
            title={t('counter.rx.verifyTitle')}
            explain={t(verifyWith === 'rx.controlled' ? 'counter.rx.verifyControlled' : 'counter.rx.verifyExplain')}
            who={t('counter.rx.pharmacist')}
            approval={verifier}
            onChange={setVerifier}
            checked={checked}
            withReason={false}
          />
        )}
        {approving && (
          <ApprovalFields
            title={t('counter.approvalTitle')}
            explain={t('counter.approvalExplain', { percent: discountPercent(totals), limit: discountLimit ?? '—' })}
            approval={approval}
            onChange={setApproval}
            checked={checked}
          />
        )}
        <ReferenceReuseFields reuse={reuse} checked={checked} />
        {!left.isZero() && lines.length > 0 && (
          <p role="status">
            {left.isPositive()
              ? t('counter.toPay', { amount: birr(left.toFixed()) })
              : t('counter.overpaid', { amount: birr(left.negate().toFixed()) })}
          </p>
        )}
        {complete.error && !(asked && approving) && !(askedToVerify && verifying) && !reuseAsked && (
          <p role="alert" className="form-error">
            {refusal ? t(`${refusedKey}.${refusal}`, errorMessage(t, complete.error)) : errorMessage(t, complete.error)}
          </p>
        )}
        <button type="submit" disabled={complete.isPending || lines.length === 0}>
          {late ? t('lateEntry.enter') : t(approving ? 'counter.completeApproved' : 'counter.complete')}
        </button>
      </form>
    </>
  );
}
