import type { DispensingOrder } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { unitName } from '../catalogue/index.js';
import { AllergyCheckFields, allergyCheckOf, emptyAllergyCheck } from '../patients/index.js';
import { usePrescription } from '../prescriptions/index.js';
import { DispensingPanel } from './DispensingPanel.js';
import { OrderStatusBadge } from './DispensingOrdersPage.js';
import { canPrintLabels } from './DispensingLabelsPage.js';
import { useCancelOrder, useDispensingOrder, useVerifyOrder } from './queries.js';

/**
 * `/dispensing-orders/:id`: one dispensing order (#113). The pharmacist checks it against the prescription (the
 * patient's allergies first, what is left on each item) and verifies it, signed in, with an optional counselling note;
 * the cash desk takes payment for it at the counter. It can be cancelled, with a reason, until it is paid.
 */
export function DispensingOrderPage() {
  const { id } = useParams();
  const order = useDispensingOrder(id);
  return (
    <section aria-labelledby="page-title">
      <QueryState query={order}>{(loaded) => <OrderDetail order={loaded} />}</QueryState>
    </section>
  );
}

function OrderDetail({ order }: { order: DispensingOrder }) {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const verify = useVerifyOrder();
  const cancel = useCancelOrder();
  const [counselling, setCounselling] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [allergy, setAllergy] = useState(emptyAllergyCheck);
  const [checked, setChecked] = useState(false);
  const sees = order.patient !== null;
  const prescription = usePrescription(sees ? order.prescription?.id : undefined);

  const verifyWith = order.controlled ? 'rx.controlled' : 'rx.dispense';
  const canVerify = order.status === 'open' && order.prescription !== null && permissions.includes(verifyWith);
  const payable = order.status === 'verified' || (order.status === 'open' && order.prescription === null);
  const canPay = payable && permissions.includes('pos.sell');
  const canCancel = order.status === 'open' || order.status === 'verified';
  const labels =
    order.prescription !== null &&
    (order.status === 'verified' || order.status === 'paid') &&
    canPrintLabels(permissions);
  const record = prescription.data?.patient.allergyRecord;
  const products = order.lines.map((line) => ({
    productId: line.product.id,
    brandName: line.product.brandName,
    genericId: line.product.genericId,
  }));
  const allergyCheck = record ? allergyCheckOf(record, products, allergy) : null;
  const given = (itemId: string) =>
    order.lines.reduce((sum, line) => (line.prescriptionItem?.id === itemId ? sum + line.baseQuantity : sum), 0);

  return (
    <>
      <div className="page-head">
        <h1 id="page-title">
          {t('orders.orderTitle', { number: order.number })} <OrderStatusBadge status={order.status} />
        </h1>
        <Link to="/dispensing-orders">{t('orders.back')}</Link>
      </div>
      <dl className="details">
        <dt>{t('orders.preparedBy')}</dt>
        <dd>
          {order.preparedBy.name}, <DateText value={order.preparedAt} dateTime />
        </dd>
        {order.note && (
          <>
            <dt>{t('orders.note')}</dt>
            <dd>{order.note}</dd>
          </>
        )}
        <dt>{t('orders.prescription')}</dt>
        <dd>
          {order.prescription ? (
            <>
              {order.prescription.number}
              {order.prescription.serialNumber ? ` — ${order.prescription.serialNumber}` : ''}
            </>
          ) : (
            t('orders.noPrescription')
          )}
        </dd>
        {order.verifiedBy && (
          <>
            <dt>{t('orders.verifiedBy')}</dt>
            <dd>
              {order.verifiedBy.name}
              {order.verifiedAt && (
                <>
                  , <DateText value={order.verifiedAt} dateTime />
                </>
              )}
            </dd>
          </>
        )}
        {order.counsellingNote && (
          <>
            <dt>{t('orders.counselling')}</dt>
            <dd>{order.counsellingNote}</dd>
          </>
        )}
        {order.sale && (
          <>
            <dt>{t('orders.sale')}</dt>
            <dd>
              <Link to={`/sales/${order.sale.id}/receipt`}>{order.sale.number}</Link>
            </dd>
          </>
        )}
        {order.cancelled && (
          <>
            <dt>{t('orders.cancelledBy')}</dt>
            <dd>
              {order.cancelled.by.name}, <DateText value={order.cancelled.at} dateTime />: {order.cancelled.reason}
            </dd>
          </>
        )}
      </dl>

      {order.prescription && sees && (
        <QueryState query={prescription}>
          {(loaded) => <DispensingPanel prescription={loaded} onSale={given} />}
        </QueryState>
      )}

      <table aria-label={t('orders.lines')}>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">{t('counter.product')}</th>
            <th scope="col">{t('counter.unit')}</th>
            <th scope="col">{t('counter.quantity')}</th>
            <th scope="col">{t('orders.item')}</th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((line) => (
            <tr key={line.lineNo}>
              <td>{line.lineNo}</td>
              <th scope="row">
                {line.product.brandName}{' '}
                {line.product.productClass !== 'otc' && (
                  <span className="badge urgent">{t(`counter.classes.${line.product.productClass}`)}</span>
                )}
              </th>
              <td>{unitName(line.unit, i18n.language)}</td>
              <td>{line.quantity}</td>
              <td>{line.prescriptionItem ? line.prescriptionItem.lineNo : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {canVerify && (
        <form
          className="product-form"
          aria-labelledby="verify-title"
          onSubmit={(event) => {
            event.preventDefault();
            setChecked(true);
            if (!allergyCheck?.complete) return;
            verify.mutate(
              { id: order.id, counsellingNote: counselling.trim(), allergyCheck: allergyCheck.input },
              // The record may have changed meanwhile: it is read again, and the pharmacist confirms it again.
              { onError: () => void prescription.refetch() },
            );
          }}
        >
          <h2 id="verify-title">{t('orders.verifyTitle')}</h2>
          <p className="muted">{t(order.controlled ? 'orders.verifyControlled' : 'orders.verifyExplain')}</p>
          {record && prescription.data ? (
            <AllergyCheckFields
              record={record}
              patientId={prescription.data.patient.id}
              products={products}
              value={allergy}
              onChange={setAllergy}
              checked={checked}
            />
          ) : (
            !sees && (
              <p role="alert" className="form-error">
                {t('allergyCheck.needsPatients')}
              </p>
            )
          )}
          <label>
            {t('orders.counselling')}
            <textarea
              maxLength={500}
              rows={2}
              value={counselling}
              placeholder={t('orders.counsellingHint')}
              onChange={(event) => setCounselling(event.target.value)}
            />
          </label>
          {verify.error && (
            <p role="alert" className="form-error">
              {errorMessage(t, verify.error)}
            </p>
          )}
          <button type="submit" className="primary" disabled={verify.isPending}>
            {t('orders.verify')}
          </button>
        </form>
      )}
      {order.status === 'open' && order.prescription !== null && !canVerify && (
        <p role="note" className="muted">
          {t('orders.awaitingVerification')}
        </p>
      )}

      <div className="actions">
        {canPay && (
          <Link className="button primary" to={`/counter?order=${order.id}`}>
            {t('orders.takePayment')}
          </Link>
        )}
        {labels && <Link to={`/dispensing-orders/${order.id}/labels`}>{t('orders.labels')}</Link>}
        {canCancel && !cancelling && (
          <button type="button" onClick={() => setCancelling(true)}>
            {t('orders.cancel')}
          </button>
        )}
      </div>
      {canCancel && cancelling && (
        <form
          className="product-form"
          aria-labelledby="cancel-title"
          onSubmit={(event) => {
            event.preventDefault();
            if (reason.trim().length < 3) return;
            cancel.mutate({ id: order.id, reason: reason.trim() }, { onSuccess: () => setCancelling(false) });
          }}
        >
          <h2 id="cancel-title">{t('orders.cancelTitle')}</h2>
          <label>
            {t('orders.reason')}
            <input
              autoFocus
              maxLength={200}
              value={reason}
              aria-invalid={reason.trim().length > 0 && reason.trim().length < 3}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          {cancel.error && (
            <p role="alert" className="form-error">
              {errorMessage(t, cancel.error)}
            </p>
          )}
          <button type="submit" disabled={cancel.isPending || reason.trim().length < 3}>
            {t('orders.confirmCancel')}
          </button>
          <button type="button" onClick={() => setCancelling(false)}>
            {t('orders.keep')}
          </button>
        </form>
      )}
    </>
  );
}
