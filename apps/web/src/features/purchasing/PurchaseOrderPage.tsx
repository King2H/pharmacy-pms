import type { PurchaseOrder } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { birr, localUnit } from './labels.js';
import { useCancelPurchaseOrder, useClosePurchaseOrder, usePurchaseOrder, useSendPurchaseOrder } from './queries.js';

/** One purchase order (#52): its lines and what can be done with it now. */
export function PurchaseOrderPage() {
  const { id = '' } = useParams();
  const order = usePurchaseOrder(id);
  return <QueryState query={order}>{(o) => <OrderView order={o} />}</QueryState>;
}

function OrderView({ order }: { order: PurchaseOrder }) {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const canManage = permissions.includes('purchasing.manage');
  const send = useSendPurchaseOrder(order.id);
  const cancel = useCancelPurchaseOrder(order.id);
  const close = useClosePurchaseOrder(order.id);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const failure = [send, cancel, close].find((m) => m.error)?.error;
  const none = t('common.none');
  const busy = send.isPending || cancel.isPending || close.isPending;
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/purchase-orders">{t('purchaseOrders.backToList')}</Link>
      </p>
      <div className="page-head">
        <h1 id="page-title">{t('purchaseOrders.orderTitle', { number: order.number })}</h1>
        <div>
          <Link className="button" to={`/purchase-orders/${order.id}/print`}>
            {t('purchaseOrders.print')}
          </Link>{' '}
          {canManage && order.status === 'draft' && (
            <>
              <Link className="button" to={`/purchase-orders/${order.id}/edit`}>
                {t('purchaseOrders.edit')}
              </Link>{' '}
              <button
                type="button"
                className="primary"
                disabled={busy || order.lines.length === 0}
                onClick={() => send.mutate()}
              >
                {t('purchaseOrders.send')}
              </button>{' '}
            </>
          )}
          {canManage && (order.status === 'draft' || order.status === 'sent') && !cancelling && (
            <button type="button" disabled={busy} onClick={() => setCancelling(true)}>
              {t('purchaseOrders.cancel')}
            </button>
          )}
          {canManage && (order.status === 'sent' || order.status === 'partially_received') && (
            <>
              <Link className="button primary" to={`/goods-receipts/new?order=${order.id}`}>
                {t('purchaseOrders.receive')}
              </Link>{' '}
            </>
          )}
          {canManage && order.status === 'partially_received' && (
            <button type="button" disabled={busy} onClick={() => close.mutate()}>
              {t('purchaseOrders.close')}
            </button>
          )}
        </div>
      </div>
      {failure && (
        <p role="alert" className="form-error">
          {errorMessage(t, failure)}
        </p>
      )}
      {cancelling && (
        <form
          className="panel"
          onSubmit={(event) => {
            event.preventDefault();
            if (reason.trim()) cancel.mutate({ reason: reason.trim() }, { onSuccess: () => setCancelling(false) });
          }}
        >
          <div className="field">
            <label htmlFor="cancel-reason">{t('purchaseOrders.cancelReason')}</label>
            <input
              id="cancel-reason"
              maxLength={500}
              value={reason}
              autoFocus
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <button type="submit" className="primary" disabled={!reason.trim() || busy}>
            {t('purchaseOrders.confirmCancel')}
          </button>{' '}
          <button type="button" onClick={() => setCancelling(false)}>
            {t('purchaseOrders.keep')}
          </button>
        </form>
      )}
      <dl className="details">
        <div>
          <dt>{t('purchaseOrders.status')}</dt>
          <dd>{t(`purchaseOrders.statuses.${order.status}`)}</dd>
        </div>
        <div>
          <dt>{t('purchaseOrders.supplier')}</dt>
          <dd>
            {order.supplier.name} ({order.supplier.code})
          </dd>
        </div>
        <div>
          <dt>{t('purchaseOrders.orderDate')}</dt>
          <dd>
            <DateText value={order.orderDate} />
          </dd>
        </div>
        <div>
          <dt>{t('purchaseOrders.expectedDate')}</dt>
          <dd>{order.expectedDate ? <DateText value={order.expectedDate} /> : none}</dd>
        </div>
        <div>
          <dt>{t('purchaseOrders.notes')}</dt>
          <dd>{order.notes ?? none}</dd>
        </div>
        {order.cancelReason && (
          <div>
            <dt>{t('purchaseOrders.cancelReason')}</dt>
            <dd>{order.cancelReason}</dd>
          </div>
        )}
      </dl>
      <OrderLines order={order} language={i18n.language} />
    </section>
  );
}

/** The lines, as on screen and on the printed order. */
export function OrderLines({ order, language }: { order: PurchaseOrder; language: string }) {
  const { t } = useTranslation();
  if (order.lines.length === 0) return <p className="muted">{t('purchaseOrders.noLines')}</p>;
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">#</th>
          <th scope="col">{t('purchaseOrders.code')}</th>
          <th scope="col">{t('purchaseOrders.product')}</th>
          <th scope="col">{t('purchaseOrders.unit')}</th>
          <th scope="col">{t('purchaseOrders.quantity')}</th>
          <th scope="col">{t('purchaseOrders.estUnitCost')}</th>
          <th scope="col">{t('purchaseOrders.lineTotal')}</th>
        </tr>
      </thead>
      <tbody>
        {order.lines.map((line) => (
          <tr key={line.id}>
            <td>{line.lineNo}</td>
            <td>{line.internalCode}</td>
            <td>{line.brandName}</td>
            <td>
              {localUnit(line, language)} ({line.factor})
            </td>
            <td>{line.quantity}</td>
            <td>{line.estUnitCost === null ? '' : birr(line.estUnitCost, language, 4)}</td>
            <td>{line.estLineTotal === null ? '' : birr(line.estLineTotal, language)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row" colSpan={6}>
            {t('purchaseOrders.estTotal')}
          </th>
          <td>{birr(order.estTotal, language)}</td>
        </tr>
      </tfoot>
    </table>
  );
}
