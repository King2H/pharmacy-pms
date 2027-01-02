import type { PurchaseOrder } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import {
  Button,
  ButtonLink,
  DetailList,
  EmptyState,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
  TotalRow,
} from '../../components/ui/index.js';
import {
  DocumentTable,
  DocumentTd,
  DocumentTh,
  documentQuiet,
  documentTotalRow,
} from '../../components/PrintedDocument.js';
import { fieldLabel, fieldStack, formAlert, formPanel } from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/purchase-orders', label: t('purchaseOrders.backToList') }}
          title={<span id="page-title">{t('purchaseOrders.orderTitle', { number: order.number })}</span>}
          actions={
            <>
              <ButtonLink to={`/purchase-orders/${order.id}/print`}>{t('purchaseOrders.print')}</ButtonLink>
              {canManage && order.status === 'draft' && (
                <>
                  <ButtonLink to={`/purchase-orders/${order.id}/edit`}>{t('purchaseOrders.edit')}</ButtonLink>
                  <Button variant="primary" disabled={busy || order.lines.length === 0} onClick={() => send.mutate()}>
                    {t('purchaseOrders.send')}
                  </Button>
                </>
              )}
              {canManage && (order.status === 'draft' || order.status === 'sent') && !cancelling && (
                <Button disabled={busy} onClick={() => setCancelling(true)}>
                  {t('purchaseOrders.cancel')}
                </Button>
              )}
              {canManage && (order.status === 'sent' || order.status === 'partially_received') && (
                <ButtonLink variant="primary" to={`/goods-receipts/new?order=${order.id}`}>
                  {t('purchaseOrders.receive')}
                </ButtonLink>
              )}
              {canManage && order.status === 'partially_received' && (
                <Button disabled={busy} onClick={() => close.mutate()}>
                  {t('purchaseOrders.close')}
                </Button>
              )}
            </>
          }
        />
        {failure && (
          <p role="alert" className={formAlert}>
            {errorMessage(t, failure)}
          </p>
        )}
        {cancelling && (
          <form
            className={formPanel}
            onSubmit={(event) => {
              event.preventDefault();
              if (reason.trim()) cancel.mutate({ reason: reason.trim() }, { onSuccess: () => setCancelling(false) });
            }}
          >
            <div className={`${fieldStack} mb-4 max-w-xl`}>
              <label htmlFor="cancel-reason" className={fieldLabel}>
                {t('purchaseOrders.cancelReason')}
              </label>
              <Input
                id="cancel-reason"
                maxLength={500}
                value={reason}
                autoFocus
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="danger" disabled={!reason.trim() || busy}>
                {t('purchaseOrders.confirmCancel')}
              </Button>
              <Button onClick={() => setCancelling(false)}>{t('purchaseOrders.keep')}</Button>
            </div>
          </form>
        )}
        <DetailList
          items={[
            { label: t('purchaseOrders.status'), value: t(`purchaseOrders.statuses.${order.status}`) },
            { label: t('purchaseOrders.supplier'), value: `${order.supplier.name} (${order.supplier.code})` },
            { label: t('purchaseOrders.orderDate'), value: <DateText value={order.orderDate} /> },
            {
              label: t('purchaseOrders.expectedDate'),
              value: order.expectedDate ? <DateText value={order.expectedDate} /> : none,
            },
            { label: t('purchaseOrders.notes'), value: order.notes ?? none },
            !!order.cancelReason && { label: t('purchaseOrders.cancelReason'), value: order.cancelReason },
          ]}
        />
        <ScreenOrderLines order={order} language={i18n.language} />
      </section>
    </PageContainer>
  );
}

/** The lines on screen; the printed order keeps its own table (`OrderLines`). */
function ScreenOrderLines({ order, language }: { order: PurchaseOrder; language: string }) {
  const { t } = useTranslation();
  if (order.lines.length === 0) return <EmptyState message={t('purchaseOrders.noLines')} />;
  return (
    <Table label={t('purchaseOrders.linesTitle')}>
      <thead>
        <tr>
          <Th numeric>#</Th>
          <Th>{t('purchaseOrders.code')}</Th>
          <Th>{t('purchaseOrders.product')}</Th>
          <Th>{t('purchaseOrders.unit')}</Th>
          <Th numeric>{t('purchaseOrders.quantity')}</Th>
          <Th numeric>{t('purchaseOrders.estUnitCost')}</Th>
          <Th numeric>{t('purchaseOrders.lineTotal')}</Th>
        </tr>
      </thead>
      <tbody>
        {order.lines.map((line) => (
          <tr key={line.id}>
            <Td numeric>{line.lineNo}</Td>
            <Td>{line.internalCode}</Td>
            <Td>{line.brandName}</Td>
            <Td>
              {localUnit(line, language)} ({line.factor})
            </Td>
            <Td numeric>{line.quantity}</Td>
            <Td numeric>{line.estUnitCost === null ? '' : birr(line.estUnitCost, language, 4)}</Td>
            <Td numeric>{line.estLineTotal === null ? '' : birr(line.estLineTotal, language)}</Td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <TotalRow>
          <Th scope="row" colSpan={6}>
            {t('purchaseOrders.estTotal')}
          </Th>
          <Td numeric>{birr(order.estTotal, language)}</Td>
        </TotalRow>
      </tfoot>
    </Table>
  );
}

/** The lines, as on screen and on the printed order. */
export function OrderLines({ order, language }: { order: PurchaseOrder; language: string }) {
  const { t } = useTranslation();
  if (order.lines.length === 0) return <p className={documentQuiet}>{t('purchaseOrders.noLines')}</p>;
  return (
    <DocumentTable>
      <thead>
        <tr>
          <DocumentTh>#</DocumentTh>
          <DocumentTh>{t('purchaseOrders.code')}</DocumentTh>
          <DocumentTh>{t('purchaseOrders.product')}</DocumentTh>
          <DocumentTh>{t('purchaseOrders.unit')}</DocumentTh>
          <DocumentTh>{t('purchaseOrders.quantity')}</DocumentTh>
          <DocumentTh>{t('purchaseOrders.estUnitCost')}</DocumentTh>
          <DocumentTh>{t('purchaseOrders.lineTotal')}</DocumentTh>
        </tr>
      </thead>
      <tbody>
        {order.lines.map((line) => (
          <tr key={line.id}>
            <DocumentTd>{line.lineNo}</DocumentTd>
            <DocumentTd>{line.internalCode}</DocumentTd>
            <DocumentTd>{line.brandName}</DocumentTd>
            <DocumentTd>
              {localUnit(line, language)} ({line.factor})
            </DocumentTd>
            <DocumentTd>{line.quantity}</DocumentTd>
            <DocumentTd>{line.estUnitCost === null ? '' : birr(line.estUnitCost, language, 4)}</DocumentTd>
            <DocumentTd>{line.estLineTotal === null ? '' : birr(line.estLineTotal, language)}</DocumentTd>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className={documentTotalRow}>
          <DocumentTh scope="row" colSpan={6}>
            {t('purchaseOrders.estTotal')}
          </DocumentTh>
          <DocumentTd>{birr(order.estTotal, language)}</DocumentTd>
        </tr>
      </tfoot>
    </DocumentTable>
  );
}
