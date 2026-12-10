import { formatExpiry, type GoodsReceipt, type GoodsReceiptIssue } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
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
    <section aria-labelledby="page-title">
      <p>
        <Link to="/goods-receipts">{t('goodsReceipts.backToList')}</Link>
      </p>
      <div className="page-head">
        <h1 id="page-title">{t('goodsReceipts.receiptTitle', { number: receipt.number })}</h1>
        {canManage && (
          <div>
            <Link className="button" to={`/goods-receipts/${receipt.id}/edit`}>
              {t('goodsReceipts.edit')}
            </Link>{' '}
            {!cancelling && (
              <button type="button" disabled={busy} onClick={() => setCancelling(true)}>
                {t('goodsReceipts.cancel')}
              </button>
            )}
          </div>
        )}
      </div>
      {failure && !(post.error && receipt.issues.length > 0) && (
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
            <label htmlFor="cancel-reason">{t('goodsReceipts.cancelReason')}</label>
            <input
              id="cancel-reason"
              maxLength={500}
              value={reason}
              autoFocus
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <button type="submit" className="primary" disabled={!reason.trim() || busy}>
            {t('goodsReceipts.confirmCancel')}
          </button>{' '}
          <button type="button" onClick={() => setCancelling(false)}>
            {t('purchaseOrders.keep')}
          </button>
        </form>
      )}
      <dl className="details">
        <div>
          <dt>{t('goodsReceipts.status')}</dt>
          <dd>{t(`goodsReceipts.statuses.${receipt.status}`)}</dd>
        </div>
        <div>
          <dt>{t('goodsReceipts.supplier')}</dt>
          <dd>
            {receipt.supplier.name} ({receipt.supplier.code})
          </dd>
        </div>
        <div>
          <dt>{t('goodsReceipts.order')}</dt>
          <dd>
            {receipt.purchaseOrder ? (
              <Link to={`/purchase-orders/${receipt.purchaseOrder.id}`}>{receipt.purchaseOrder.number}</Link>
            ) : (
              none
            )}
          </dd>
        </div>
        <div>
          <dt>{t('goodsReceipts.invoiceNo')}</dt>
          <dd>{receipt.supplierInvoiceNo ?? none}</dd>
        </div>
        <div>
          <dt>{t('goodsReceipts.invoiceDate')}</dt>
          <dd>{receipt.invoiceDate ? <DateText value={receipt.invoiceDate} /> : none}</dd>
        </div>
        <div>
          <dt>{t('goodsReceipts.invoiceTax')}</dt>
          <dd>{birr(receipt.invoiceTaxAmount, i18n.language)}</dd>
        </div>
        <div>
          <dt>{t('goodsReceipts.invoiceTotal')}</dt>
          <dd>{birr(receipt.invoiceTotal, i18n.language)}</dd>
        </div>
        {receipt.postedDate && (
          <div>
            <dt>{t('goodsReceipts.postedDate')}</dt>
            <dd>
              <DateText value={receipt.postedDate} /> · {receipt.postedBy}
            </dd>
          </div>
        )}
        <div>
          <dt>{t('goodsReceipts.notes')}</dt>
          <dd>{receipt.notes ?? none}</dd>
        </div>
        {receipt.cancelReason && (
          <div>
            <dt>{t('goodsReceipts.cancelReason')}</dt>
            <dd>{receipt.cancelReason}</dd>
          </div>
        )}
      </dl>

      {receipt.status === 'draft' && (
        <div className="panel" aria-labelledby="checks-title">
          <h2 id="checks-title">{t('goodsReceipts.checksTitle')}</h2>
          {receipt.issues.length === 0 ? (
            <p role="status">{t('goodsReceipts.readyToPost')}</p>
          ) : (
            <>
              <IssueList title={t('goodsReceipts.errors')} issues={errors} />
              <IssueList title={t('goodsReceipts.warnings')} issues={warnings} />
            </>
          )}
          {canManage && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                post.mutate({ confirmWarnings: confirmed });
              }}
            >
              {errors.length === 0 && warnings.length > 0 && (
                <label>
                  <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />{' '}
                  {t('goodsReceipts.confirmWarnings')}
                </label>
              )}
              <p>
                <button
                  type="submit"
                  className="primary"
                  disabled={busy || errors.length > 0 || (warnings.length > 0 && !confirmed)}
                >
                  {t('goodsReceipts.post')}
                </button>
              </p>
              <p className="muted">{t('goodsReceipts.postNote')}</p>
            </form>
          )}
        </div>
      )}
      <ReceiptLines receipt={receipt} language={i18n.language} />
    </section>
  );
}

function IssueList({ title, issues }: { title: string; issues: GoodsReceiptIssue[] }) {
  const { t } = useTranslation();
  if (issues.length === 0) return null;
  return (
    <>
      <h3>{title}</h3>
      <ul aria-label={title}>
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
  if (receipt.lines.length === 0) return <p className="muted">{t('goodsReceipts.noLines')}</p>;
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">{t('purchaseOrders.product')}</th>
            <th scope="col">{t('purchaseOrders.unit')}</th>
            <th scope="col">{t('goodsReceipts.batch')}</th>
            <th scope="col">{t('goodsReceipts.expiry')}</th>
            <th scope="col">{t('goodsReceipts.location')}</th>
            <th scope="col">{t('goodsReceipts.paidQty')}</th>
            <th scope="col">{t('goodsReceipts.bonusQty')}</th>
            <th scope="col">{t('goodsReceipts.unitCost')}</th>
            <th scope="col">{t('purchaseOrders.lineTotal')}</th>
            <th scope="col">{t('goodsReceipts.baseUnitCost')}</th>
          </tr>
        </thead>
        <tbody>
          {receipt.lines.map((line) => (
            <tr key={line.id}>
              <td>{line.lineNo}</td>
              <td>
                {line.brandName} ({line.internalCode})
              </td>
              <td>
                {localUnit(line, language)} ({line.factor})
              </td>
              <td>{line.batchNo}</td>
              <td>{formatExpiry({ date: line.expiryDate, precision: line.expiryPrecision })}</td>
              <td>{localName(line.location, language)}</td>
              <td>{line.paidQty}</td>
              <td>{line.bonusQty}</td>
              <td>{birr(line.unitCost, language, 4)}</td>
              <td>{birr(line.lineTotal, language)}</td>
              <td>{birr(line.baseUnitCost, language, 4)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={9}>
              {t('goodsReceipts.total')}
            </th>
            <td>{birr(receipt.total, language)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
