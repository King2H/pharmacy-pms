import type { PurchaseOrder } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { OrderLines } from './PurchaseOrderPage.js';
import { usePurchaseOrder } from './queries.js';

/**
 * The order as the supplier receives it (#52): printed from the browser, or saved as PDF from its print dialog.
 * A draft prints with DRAFT on it, so it is not mistaken for an order.
 */
export function PurchaseOrderPrintPage() {
  const { id = '' } = useParams();
  const order = usePurchaseOrder(id);
  return <QueryState query={order}>{(o) => <PrintedOrder order={o} />}</QueryState>;
}

function PrintedOrder({ order }: { order: PurchaseOrder }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const am = language === 'am';
  const line = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ');
  return (
    <article className="printed-document" aria-labelledby="page-title">
      <p className="no-print">
        <Link to={`/purchase-orders/${order.id}`}>{t('purchaseOrders.backToOrder')}</Link>{' '}
        <button type="button" className="primary" onClick={() => window.print()}>
          {t('purchaseOrders.printNow')}
        </button>
      </p>
      <header className="document-head">
        <div>
          <strong>{am ? order.buyer.nameAm : order.buyer.nameEn}</strong>
          <br />
          {am ? order.branch.nameAm : order.branch.nameEn}
          <br />
          {line(order.branch.address, order.branch.phone)}
          <br />
          {line(
            order.buyer.tin && `${t('purchaseOrders.tin')} ${order.buyer.tin}`,
            order.buyer.licenceNo && `${t('purchaseOrders.licence')} ${order.buyer.licenceNo}`,
          )}
        </div>
        <div>
          <h1 id="page-title">{t('purchaseOrders.printedTitle')}</h1>
          {order.status === 'draft' && <p className="document-stamp">{t('purchaseOrders.draftStamp')}</p>}
          {order.status === 'cancelled' && <p className="document-stamp">{t('purchaseOrders.cancelledStamp')}</p>}
          <p>
            {t('purchaseOrders.number')}: <strong>{order.number}</strong>
            <br />
            {t('purchaseOrders.orderDate')}: <DateText value={order.orderDate} />
            {order.expectedDate && (
              <>
                <br />
                {t('purchaseOrders.expectedDate')}: <DateText value={order.expectedDate} />
              </>
            )}
          </p>
        </div>
      </header>
      <section aria-label={t('purchaseOrders.supplier')} className="document-party">
        <h2>{t('purchaseOrders.to')}</h2>
        <p>
          <strong>{order.supplier.name}</strong>
          <br />
          {line(
            order.supplier.tin && `${t('purchaseOrders.tin')} ${order.supplier.tin}`,
            order.supplier.phone,
            order.supplier.email,
          )}
          <br />
          {order.supplier.address}
        </p>
      </section>
      <OrderLines order={order} language={language} />
      {order.notes && (
        <p>
          <strong>{t('purchaseOrders.notes')}:</strong> {order.notes}
        </p>
      )}
      <p className="muted">{t('purchaseOrders.costNote')}</p>
      <footer className="document-signatures">
        <p>{t('purchaseOrders.preparedBy')}: ______________________</p>
        <p>{t('purchaseOrders.approvedBy')}: ______________________</p>
      </footer>
    </article>
  );
}
