import { formatExpiry, type StockTransfer } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { localName, unitName } from '../catalogue/index.js';
import { useCancelStockTransfer, usePostStockTransfer, useStockTransfer } from './queries.js';

/** One stock transfer (#63): a draft to post or cancel, or the posted record. */
export function StockTransferPage() {
  const { id = '' } = useParams();
  const transfer = useStockTransfer(id);
  return <QueryState query={transfer}>{(tr) => <TransferView transfer={tr} />}</QueryState>;
}

function TransferView({ transfer }: { transfer: StockTransfer }) {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const language = i18n.language;
  const canManage = permissions.includes('inventory.adjust') && transfer.status === 'draft';
  const post = usePostStockTransfer(transfer.id);
  const cancel = useCancelStockTransfer(transfer.id);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const busy = post.isPending || cancel.isPending;
  const failure = [post, cancel].find((m) => m.error)?.error;
  // A post refused because the draft no longer holds says which line, and why.
  const issues = failure instanceof ApiError ? failure.issues : [];
  const none = t('common.none');
  const short = transfer.lines.some((line) => line.baseQuantity > line.available);
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/stock-transfers">{t('transfers.backToList')}</Link>
      </p>
      <div className="page-head">
        <h1 id="page-title">{t('transfers.transferTitle', { number: transfer.number })}</h1>
        {canManage && (
          <div>
            <Link className="button" to={`/stock-transfers/${transfer.id}/edit`}>
              {t('transfers.edit')}
            </Link>{' '}
            {!cancelling && (
              <button type="button" disabled={busy} onClick={() => setCancelling(true)}>
                {t('transfers.cancel')}
              </button>
            )}
          </div>
        )}
      </div>
      {failure && (
        <div role="alert" className="form-error">
          <p>{errorMessage(t, failure)}</p>
          {issues.length > 0 && (
            <ul>
              {issues.map((issue, index) => (
                <li key={index}>
                  {typeof issue.path[2] === 'number' && `${t('transfers.lineNo', { line: issue.path[2] + 1 })}: `}
                  {t(`transfers.issues.${String(issue.path.at(-1))}`, { defaultValue: issue.message })}
                </li>
              ))}
            </ul>
          )}
        </div>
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
            <label htmlFor="cancel-reason">{t('transfers.cancelReason')}</label>
            <input
              id="cancel-reason"
              maxLength={500}
              value={reason}
              autoFocus
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <button type="submit" className="primary" disabled={!reason.trim() || busy}>
            {t('transfers.confirmCancel')}
          </button>{' '}
          <button type="button" onClick={() => setCancelling(false)}>
            {t('transfers.keep')}
          </button>
        </form>
      )}
      <dl className="details">
        <div>
          <dt>{t('transfers.status')}</dt>
          <dd>{t(`transfers.statuses.${transfer.status}`)}</dd>
        </div>
        <div>
          <dt>{t('transfers.from')}</dt>
          <dd>
            {localName(transfer.from, language)} ({t(`transfers.kinds.${transfer.from.kind}`)})
          </dd>
        </div>
        <div>
          <dt>{t('transfers.to')}</dt>
          <dd>
            {localName(transfer.to, language)} ({t(`transfers.kinds.${transfer.to.kind}`)})
          </dd>
        </div>
        <div>
          <dt>{t('transfers.createdBy')}</dt>
          <dd>
            <DateText value={transfer.createdAt.slice(0, 10)} /> · {transfer.createdBy ?? none}
          </dd>
        </div>
        {transfer.postedDate && (
          <div>
            <dt>{t('transfers.postedDate')}</dt>
            <dd>
              <DateText value={transfer.postedDate} /> · {transfer.postedBy}
            </dd>
          </div>
        )}
        <div>
          <dt>{t('transfers.notes')}</dt>
          <dd>{transfer.notes ?? none}</dd>
        </div>
        {transfer.cancelReason && (
          <div>
            <dt>{t('transfers.cancelReason')}</dt>
            <dd>{transfer.cancelReason}</dd>
          </div>
        )}
      </dl>

      <h2 id="lines-title">{t('transfers.linesTitle')}</h2>
      <table aria-labelledby="lines-title">
        <thead>
          <tr>
            <th scope="col">{t('transfers.product')}</th>
            <th scope="col">{t('transfers.batch')}</th>
            <th scope="col">{t('transfers.expiry')}</th>
            <th scope="col">{t('transfers.quantity')}</th>
            <th scope="col">{t('transfers.baseQuantity')}</th>
            {transfer.status === 'draft' && <th scope="col">{t('transfers.available')}</th>}
          </tr>
        </thead>
        <tbody>
          {transfer.lines.map((line) => (
            <tr key={line.lineNo}>
              <td>
                {line.product.brandName} ({line.product.internalCode})
              </td>
              <td>
                {line.lot.batchNo}
                {line.lot.batchStatus !== 'ok' && ` · ${t(`stock.states.${line.lot.batchStatus}`)}`}
              </td>
              <td>{formatExpiry({ date: line.lot.expiryDate, precision: line.lot.expiryPrecision })}</td>
              <td>
                {line.quantity} {unitName(line.unit, language)}
              </td>
              <td>{line.baseQuantity}</td>
              {transfer.status === 'draft' && <td>{line.available}</td>}
            </tr>
          ))}
        </tbody>
      </table>

      {canManage && (
        <div className="panel">
          {short && (
            <p role="status" className="form-error">
              {t('transfers.notEnough')}
            </p>
          )}
          <p className="muted">{t('transfers.postNote')}</p>
          <button type="button" className="primary" disabled={busy} onClick={() => post.mutate()}>
            {t('transfers.post')}
          </button>
        </div>
      )}
    </section>
  );
}
