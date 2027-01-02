import type { PurchaseOrder } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { documentHeading, documentQuiet, documentSignatures, documentTitle } from '../../components/PrintedDocument.js';
import { Button } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import { OrderLines } from './PurchaseOrderPage.js';
import { usePurchaseOrder } from './queries.js';

/** DRAFT or CANCELLED, boxed, so the paper is not mistaken for an order. */
const stamp =
  'inline-block border-2 border-solid border-current px-[0.6rem] py-[0.1rem] tracking-[0.1em] [font-weight:700]';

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
      <p className="mt-0 mb-4 flex flex-wrap items-center gap-4 print:hidden">
        <Link to={`/purchase-orders/${order.id}`} className={textLink}>
          {t('purchaseOrders.backToOrder')}
        </Link>
        <Button variant="primary" onClick={() => window.print()}>
          {t('purchaseOrders.printNow')}
        </Button>
      </p>
      <header className="mb-4 flex justify-between gap-8">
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
          <h1 id="page-title" className={`mt-0 ${documentTitle}`}>
            {t('purchaseOrders.printedTitle')}
          </h1>
          {order.status === 'draft' && <p className={stamp}>{t('purchaseOrders.draftStamp')}</p>}
          {order.status === 'cancelled' && <p className={stamp}>{t('purchaseOrders.cancelledStamp')}</p>}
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
      <section aria-label={t('purchaseOrders.supplier')}>
        <h2 className={documentHeading}>{t('purchaseOrders.to')}</h2>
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
      <p className={documentQuiet}>{t('purchaseOrders.costNote')}</p>
      <footer className={documentSignatures}>
        <p>{t('purchaseOrders.preparedBy')}: ______________________</p>
        <p>{t('purchaseOrders.approvedBy')}: ______________________</p>
      </footer>
    </article>
  );
}
