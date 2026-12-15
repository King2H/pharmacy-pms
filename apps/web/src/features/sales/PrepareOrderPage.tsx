import type { DispensingOrder, PrescriptionSummary } from '@pms/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { ProductPicker, unitName, type PickedProduct } from '../catalogue/index.js';
import { PrescriptionPicker, usePrescription } from '../prescriptions/index.js';
import { addProduct, baseQuantity, dispensing, type CartLine } from './cart.js';
import { DispensingPanel } from './DispensingPanel.js';
import { counterProductQuery, useCounterSettings, usePrepareOrder } from './queries.js';

/**
 * `/dispensing-orders/new`: prepare a dispensing order where the counter works in two steps (#113). Whoever may sell
 * rings up the medicines as at the counter, F5 finds the prescription and each line is given from the item that
 * prescribes it; the order goes to a pharmacist to verify, then to the cash desk. No shift is needed: no money is
 * taken here. An order reserves nothing, so stock and the prescription are checked again when it is paid.
 */
export function PrepareOrderPage() {
  const { t } = useTranslation();
  const settings = useCounterSettings();
  return (
    <section aria-labelledby="page-title" className="counter">
      <h1 id="page-title">{t('orders.prepareTitle')}</h1>
      <QueryState query={settings}>
        {({ counterMode }) =>
          counterMode === 'two_step' ? (
            <PrepareOrder />
          ) : (
            <p role="note" className="notice">
              {t('orders.oneStep')} <Link to="/counter">{t('nav.counter')}</Link>
            </p>
          )
        }
      </QueryState>
    </section>
  );
}

function PrepareOrder() {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const prepare = usePrepareOrder();
  const session = useSignedIn();
  const [lines, setLines] = useState<CartLine[]>([]);
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<PrescriptionSummary | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sent, setSent] = useState<DispensingOrder | null>(null);
  const [checked, setChecked] = useState(false);
  const prescription = usePrescription(picked?.id);
  const searchRef = useRef<HTMLInputElement>(null);
  const prescriptionRef = useRef<HTMLInputElement>(null);

  const canDispense = (['patients.view', 'patients.manage'] as const).some((code) =>
    session.permissions.includes(code),
  );
  const items = picked ? (prescription.data?.items ?? []) : [];
  const links = dispensing(lines, items);
  const dispenses = picked !== null && links.some((link) => link.item !== null);
  const ready =
    lines.length > 0 &&
    links.every((link) => link.issue === null) &&
    (!picked || (prescription.data !== undefined && dispenses));

  const pick = async (product: PickedProduct, unitId: string | null) => {
    setNotice(null);
    try {
      const read = await client.fetchQuery(counterProductQuery(product.id));
      const next = addProduct(lines, read, unitId);
      if (!next) setNotice(t('counter.noPrice', { name: read.brandName }));
      else {
        setLines(next);
        setSent(null);
      }
    } catch (error) {
      setNotice(errorMessage(t, error));
    }
  };
  const updateLine = (index: number, change: Partial<CartLine>) =>
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...change } : line)));
  const onKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'F5') {
      event.preventDefault();
      prescriptionRef.current?.focus();
    }
  };

  const submit = () => {
    setChecked(true);
    if (!ready || prepare.isPending) return;
    prepare.mutate(
      {
        note: note.trim(),
        ...(dispenses && picked ? { prescriptionId: picked.id } : {}),
        lines: lines.map((line, index) => ({
          unitId: line.unitId,
          quantity: line.quantity,
          ...(dispenses && links[index]?.item ? { prescriptionItemId: links[index].item.id } : {}),
        })),
      },
      {
        onSuccess: (order) => {
          setSent(order);
          setLines([]);
          setNote('');
          setPicked(null);
          setChecked(false);
          searchRef.current?.focus();
        },
      },
    );
  };

  return (
    <div onKeyDown={onKeys}>
      <p className="muted">{t('orders.prepareExplain')}</p>
      {sent && (
        <p role="status" className="notice">
          {t(sent.prescription ? 'orders.sentToVerify' : 'orders.sentToPay', { number: sent.number })}{' '}
          <Link to={`/dispensing-orders/${sent.id}`}>{t('orders.open')}</Link>
        </p>
      )}
      {canDispense && (
        <section className="dispensing" aria-label={t('counter.rx.title')}>
          <PrescriptionPicker
            label={t('counter.rx.find')}
            value={picked}
            onChange={(next) => {
              setPicked(next);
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
      <ProductPicker onPick={(product, unitId) => void pick(product, unitId)} inputRef={searchRef} autoFocus />
      {notice && (
        <p role="alert" className="form-error">
          {notice}
        </p>
      )}
      {lines.length === 0 ? (
        <p className="muted">{t('counter.empty')}</p>
      ) : (
        <table aria-label={t('counter.lines')}>
          <thead>
            <tr>
              <th scope="col">{t('counter.product')}</th>
              <th scope="col">{t('counter.unit')}</th>
              <th scope="col">{t('counter.quantity')}</th>
              <th scope="col">
                <span className="visually-hidden">{t('counter.remove')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => {
              const product = line.product.brandName;
              const link = links[index];
              return (
                <tr key={`${line.product.id}-${line.unitId}`}>
                  <th scope="row">
                    {product}{' '}
                    {line.product.productClass !== 'otc' && (
                      <span className="badge urgent">{t(`counter.classes.${line.product.productClass}`)}</span>
                    )}
                    {dispenses && link?.item && link.issue === null && (
                      <span className="muted"> {t('counter.rx.fromItem', { line: link.item.lineNo })}</span>
                    )}
                    {link?.issue && (
                      <span className="form-error" role="alert">
                        {' '}
                        {t(`counter.rx.issues.${link.issue}`)}
                      </span>
                    )}
                  </th>
                  <td>
                    <select
                      aria-label={t('counter.unitOf', { product })}
                      value={line.unitId}
                      onChange={(event) => updateLine(index, { unitId: event.target.value })}
                    >
                      {line.product.units.map((option) => (
                        <option key={option.id} value={option.id}>
                          {unitName(option, i18n.language)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      aria-label={t('counter.quantityOf', { product })}
                      type="number"
                      min={1}
                      step={1}
                      inputMode="numeric"
                      value={line.quantity}
                      onChange={(event) => {
                        const quantity = Number(event.target.value);
                        if (Number.isInteger(quantity) && quantity >= 1) updateLine(index, { quantity });
                      }}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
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
      )}
      <form
        className="product-form"
        noValidate
        aria-label={t('orders.prepareTitle')}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label>
          {t('orders.note')}
          <input
            maxLength={200}
            value={note}
            placeholder={t('orders.noteHint')}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        {checked && picked && !dispenses && lines.length > 0 && (
          <p role="alert" className="form-error">
            {t('orders.nothingFromPrescription')}
          </p>
        )}
        {prepare.error && (
          <p role="alert" className="form-error">
            {errorMessage(t, prepare.error)}
          </p>
        )}
        <button type="submit" className="primary" disabled={prepare.isPending || lines.length === 0}>
          {t(dispenses ? 'orders.sendToVerify' : 'orders.sendToPay')}
        </button>
      </form>
    </div>
  );
}
