import { formatExpiry, type GoodsReceipt, type GoodsReceiptIssue } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import {
  Button,
  ButtonLink,
  Card,
  Checkbox,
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
import { fieldLabel, fieldStack, formAlert, formPanel, textLink } from '../../components/ui/styles.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { localName } from '../catalogue/index.js';
import { birr, localUnit } from './labels.js';
import { useCancelGoodsReceipt, useGoodsReceipt, usePostGoodsReceipt } from './queries.js';

/** One goods receipt (#53): a draft with what posting would say, or the posted record. */
export function GoodsReceiptPage() {
  const { id = '' } = useParams();
  const receipt = useGoodsReceipt(id);
  return <QueryState query={receipt}>{(r) => <ReceiptView receipt={r} />}</QueryState>;
}

function ReceiptView({ receipt }: { receipt: GoodsReceipt }) {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const canManage = permissions.includes('purchasing.manage') && receipt.status === 'draft';
  const post = usePostGoodsReceipt(receipt.id);
  const cancel = useCancelGoodsReceipt(receipt.id);
  const [confirmed, setConfirmed] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const errors = receipt.issues.filter((issue) => issue.severity === 'error');
  const warnings = receipt.issues.filter((issue) => issue.severity === 'warning');
  const busy = post.isPending || cancel.isPending;
  const failure = [post, cancel].find((m) => m.error)?.error;
  const none = t('common.none');
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/goods-receipts', label: t('goodsReceipts.backToList') }}
          title={<span id="page-title">{t('goodsReceipts.receiptTitle', { number: receipt.number })}</span>}
          actions={
            canManage && (
              <>
                <ButtonLink to={`/goods-receipts/${receipt.id}/edit`}>{t('goodsReceipts.edit')}</ButtonLink>
                {!cancelling && (
                  <Button disabled={busy} onClick={() => setCancelling(true)}>
                    {t('goodsReceipts.cancel')}
                  </Button>
                )}
              </>
            )
          }
        />
        {failure && !(post.error && receipt.issues.length > 0) && (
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
                {t('goodsReceipts.cancelReason')}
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
                {t('goodsReceipts.confirmCancel')}
              </Button>
              <Button onClick={() => setCancelling(false)}>{t('purchaseOrders.keep')}</Button>
            </div>
          </form>
        )}
        <DetailList
          items={[
            { label: t('goodsReceipts.status'), value: t(`goodsReceipts.statuses.${receipt.status}`) },
            { label: t('goodsReceipts.supplier'), value: `${receipt.supplier.name} (${receipt.supplier.code})` },
            {
              label: t('goodsReceipts.order'),
              value: receipt.purchaseOrder ? (
                <Link to={`/purchase-orders/${receipt.purchaseOrder.id}`} className={textLink}>
                  {receipt.purchaseOrder.number}
                </Link>
              ) : (
                none
              ),
            },
            { label: t('goodsReceipts.invoiceNo'), value: receipt.supplierInvoiceNo ?? none },
            {
              label: t('goodsReceipts.invoiceDate'),
              value: receipt.invoiceDate ? <DateText value={receipt.invoiceDate} /> : none,
            },
            { label: t('goodsReceipts.invoiceTax'), value: birr(receipt.invoiceTaxAmount, i18n.language) },
            { label: t('goodsReceipts.invoiceTotal'), value: birr(receipt.invoiceTotal, i18n.language) },
            !!receipt.postedDate && {
              label: t('goodsReceipts.postedDate'),
              value: (
                <>
                  <DateText value={receipt.postedDate} /> · {receipt.postedBy}
                </>
              ),
            },
            { label: t('goodsReceipts.notes'), value: receipt.notes ?? none },
            !!receipt.cancelReason && { label: t('goodsReceipts.cancelReason'), value: receipt.cancelReason },
          ]}
        />

        {receipt.status === 'draft' && (
          <Card title={t('goodsReceipts.checksTitle')} className="mb-6">
            {receipt.issues.length === 0 ? (
              <p role="status" className="mt-0 mb-4 text-body text-text">
                {t('goodsReceipts.readyToPost')}
              </p>
            ) : (
              <>
                <IssueList title={t('goodsReceipts.errors')} issues={errors} tone="text-danger" />
                <IssueList title={t('goodsReceipts.warnings')} issues={warnings} tone="text-text" />
              </>
            )}
            {canManage && (
              <form
                className="flex flex-col gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  post.mutate({ confirmWarnings: confirmed });
                }}
              >
                {errors.length === 0 && warnings.length > 0 && (
                  <Checkbox
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    label={t('goodsReceipts.confirmWarnings')}
                  />
                )}
                <div>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={busy || errors.length > 0 || (warnings.length > 0 && !confirmed)}
                  >
                    {t('goodsReceipts.post')}
                  </Button>
                </div>
                <p className="m-0 text-small text-text-muted">{t('goodsReceipts.postNote')}</p>
              </form>
            )}
          </Card>
        )}
        <ReceiptLines receipt={receipt} language={i18n.language} />
      </section>
    </PageContainer>
  );
}

function IssueList({ title, issues, tone }: { title: string; issues: GoodsReceiptIssue[]; tone: string }) {
  const { t } = useTranslation();
  if (issues.length === 0) return null;
  return (
    <>
      <h3 className="mt-0 mb-2 text-body font-semibold text-text">{title}</h3>
      <ul aria-label={title} className={`mt-0 mb-4 pl-6 text-body ${tone}`}>
        {issues.map((issue, index) => (
          <li key={index}>
            {issue.lineNo === null ? '' : `${t('goodsReceipts.lineNo', { line: issue.lineNo })}: `}
            {t(`goodsReceipts.issues.${issue.code}`)}
          </li>
        ))}
      </ul>
    </>
  );
}

function ReceiptLines({ receipt, language }: { receipt: GoodsReceipt; language: string }) {
  const { t } = useTranslation();
  if (receipt.lines.length === 0) return <EmptyState message={t('goodsReceipts.noLines')} />;
  return (
    <Table label={t('purchaseOrders.linesTitle')}>
      <thead>
        <tr>
          <Th numeric>#</Th>
          <Th>{t('purchaseOrders.product')}</Th>
          <Th>{t('purchaseOrders.unit')}</Th>
          <Th>{t('goodsReceipts.batch')}</Th>
          <Th>{t('goodsReceipts.expiry')}</Th>
          <Th>{t('goodsReceipts.location')}</Th>
          <Th numeric>{t('goodsReceipts.paidQty')}</Th>
          <Th numeric>{t('goodsReceipts.bonusQty')}</Th>
          <Th numeric>{t('goodsReceipts.unitCost')}</Th>
          <Th numeric>{t('purchaseOrders.lineTotal')}</Th>
          <Th numeric>{t('goodsReceipts.baseUnitCost')}</Th>
        </tr>
      </thead>
      <tbody>
        {receipt.lines.map((line) => (
          <tr key={line.id}>
            <Td numeric>{line.lineNo}</Td>
            <Td>
              {line.brandName} ({line.internalCode})
            </Td>
            <Td>
              {localUnit(line, language)} ({line.factor})
            </Td>
            <Td>{line.batchNo}</Td>
            <Td>{formatExpiry({ date: line.expiryDate, precision: line.expiryPrecision })}</Td>
            <Td>{localName(line.location, language)}</Td>
            <Td numeric>{line.paidQty}</Td>
            <Td numeric>{line.bonusQty}</Td>
            <Td numeric>{birr(line.unitCost, language, 4)}</Td>
            <Td numeric>{birr(line.lineTotal, language)}</Td>
            <Td numeric>{birr(line.baseUnitCost, language, 4)}</Td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <TotalRow>
          <Th scope="row" colSpan={9}>
            {t('goodsReceipts.total')}
          </Th>
          <Td numeric>{birr(receipt.total, language)}</Td>
          <Td />
        </TotalRow>
      </tfoot>
    </Table>
  );
}
