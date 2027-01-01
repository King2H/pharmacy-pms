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
import {
  Badge,
  Button,
  Input,
  Notice,
  PageContainer,
  PageHeader,
  Select,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { fieldLabel, fieldStack, formAlert, formPanel, textLink } from '../../components/ui/styles.js';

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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('orders.prepareTitle')}</span>} />
        <QueryState query={settings}>
          {({ counterMode }) =>
            counterMode === 'two_step' ? (
              <PrepareOrder />
            ) : (
              <Notice standing>
                {t('orders.oneStep')}{' '}
                <Link to="/counter" className={textLink}>
                  {t('nav.counter')}
                </Link>
              </Notice>
            )
          }
        </QueryState>
      </section>
    </PageContainer>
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
      <p className="mt-0 mb-4 text-body text-text-muted">{t('orders.prepareExplain')}</p>
      {sent && (
        <Notice tone="success">
          {t(sent.prescription ? 'orders.sentToVerify' : 'orders.sentToPay', { number: sent.number })}{' '}
          <Link to={`/dispensing-orders/${sent.id}`} className={textLink}>
            {t('orders.open')}
          </Link>
        </Notice>
      )}
      {canDispense && (
        <section className="mb-4 flex flex-col gap-3" aria-label={t('counter.rx.title')}>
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
        <p role="alert" className={`${formAlert} mt-4`}>
          {notice}
        </p>
      )}
      {lines.length === 0 ? (
        <p className="my-4 text-body text-text-muted">{t('counter.empty')}</p>
      ) : (
        <div className="mt-4">
          <Table label={t('counter.lines')}>
            <thead>
              <tr>
                <Th>{t('counter.product')}</Th>
                <Th>{t('counter.unit')}</Th>
                <Th>{t('counter.quantity')}</Th>
                <Th>
                  <span className="visually-hidden">{t('counter.remove')}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const product = line.product.brandName;
                const link = links[index];
                return (
                  <tr key={`${line.product.id}-${line.unitId}`}>
                    <Th scope="row">
                      {product}{' '}
                      {line.product.productClass !== 'otc' && (
                        <Badge tone="danger">{t(`counter.classes.${line.product.productClass}`)}</Badge>
                      )}
                      {dispenses && link?.item && link.issue === null && (
                        <span className="font-normal text-text-muted">
                          {' '}
                          {t('counter.rx.fromItem', { line: link.item.lineNo })}
                        </span>
                      )}
                      {link?.issue && (
                        <span className="font-medium text-danger" role="alert">
                          {' '}
                          {t(`counter.rx.issues.${link.issue}`)}
                        </span>
                      )}
                    </Th>
                    <Td>
                      <Select
                        aria-label={t('counter.unitOf', { product })}
                        value={line.unitId}
                        onChange={(event) => updateLine(index, { unitId: event.target.value })}
                      >
                        {line.product.units.map((option) => (
                          <option key={option.id} value={option.id}>
                            {unitName(option, i18n.language)}
                          </option>
                        ))}
                      </Select>
                    </Td>
                    <Td>
                      <div className="w-24">
                        <Input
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
                      </div>
                    </Td>
                    <Td>
                      <Button
                        onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                        aria-label={t('counter.removeLine', { product })}
                      >
                        ×
                      </Button>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </div>
      )}
      <form
        className={`${formPanel} flex max-w-2xl flex-col gap-4`}
        noValidate
        aria-label={t('orders.prepareTitle')}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className={fieldStack}>
          <label htmlFor="order-note" className={fieldLabel}>
            {t('orders.note')}
          </label>
          <Input
            id="order-note"
            maxLength={200}
            value={note}
            placeholder={t('orders.noteHint')}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        {checked && picked && !dispenses && lines.length > 0 && (
          <p role="alert" className={`${formAlert} mb-0`}>
            {t('orders.nothingFromPrescription')}
          </p>
        )}
        {prepare.error && (
          <p role="alert" className={`${formAlert} mb-0`}>
            {errorMessage(t, prepare.error)}
          </p>
        )}
        <div>
          <Button type="submit" variant="primary" disabled={prepare.isPending || lines.length === 0}>
            {t(dispenses ? 'orders.sendToVerify' : 'orders.sendToPay')}
          </Button>
        </div>
      </form>
    </div>
  );
}
