import { formatExpiry, type Batch } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { localName } from '../catalogue/index.js';
import { DocumentLink } from './DocumentLink.js';
import { useBatch, useChangeBatchStatus } from './queries.js';

/** One batch (#64): its status, block or unblock, and its trace: where it came from and where it went. */
export function BatchPage() {
  const { id = '' } = useParams();
  const batch = useBatch(id);
  return <QueryState query={batch}>{(b) => <BatchView batch={b} />}</QueryState>;
}

function BatchView({ batch }: { batch: Batch }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const { permissions } = useSignedIn();
  const change = useChangeBatchStatus(batch.id);
  const action = batch.status === 'ok' ? 'block' : batch.status === 'blocked' ? 'unblock' : null;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const none = t('common.none');
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/batches">{t('batches.backToList')}</Link>
        {' · '}
        <Link to={`/batches/${batch.id}/sales`}>{t('batchTrace.salesLink')}</Link>
      </p>
      <div className="page-head">
        <h1 id="page-title">{t('batches.batchTitle', { batchNo: batch.batchNo, product: batch.product.brandName })}</h1>
        {permissions.includes('batches.block') && action && !open && (
          <button type="button" onClick={() => setOpen(true)}>
            {t(`batches.${action}`)}
          </button>
        )}
      </div>
      {change.error && (
        <p role="alert" className="form-error">
          {errorMessage(t, change.error)}
        </p>
      )}
      {open && action && (
        <form
          className="panel"
          onSubmit={(event) => {
            event.preventDefault();
            if (!reason.trim()) return;
            change.mutate(
              { action, body: { reason: reason.trim(), reference: reference.trim() } },
              {
                onSuccess: () => {
                  setOpen(false);
                  setReason('');
                  setReference('');
                },
              },
            );
          }}
        >
          <p className="muted">{t(`batches.${action}Explain`)}</p>
          <div className="field">
            <label htmlFor="batch-reason">{t('batches.reason')}</label>
            <input
              id="batch-reason"
              maxLength={500}
              autoFocus
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="batch-reference">{t('batches.reference')}</label>
            <input
              id="batch-reference"
              maxLength={100}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </div>
          <button type="submit" className="primary" disabled={!reason.trim() || change.isPending}>
            {t(`batches.confirm.${action}`)}
          </button>{' '}
          <button type="button" onClick={() => setOpen(false)}>
            {t('transfers.keep')}
          </button>
        </form>
      )}
      <dl className="details">
        <div>
          <dt>{t('batches.status')}</dt>
          <dd>{t(`batches.statuses.${batch.status}`)}</dd>
        </div>
        <div>
          <dt>{t('batches.product')}</dt>
          <dd>
            {batch.product.brandName} ({batch.product.internalCode})
          </dd>
        </div>
        <div>
          <dt>{t('batches.expiry')}</dt>
          <dd>{formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision })}</dd>
        </div>
        <div>
          <dt>{t('batches.mfgDate')}</dt>
          <dd>{batch.mfgDate ? <DateText value={batch.mfgDate} /> : none}</dd>
        </div>
        <div>
          <dt>{t('batches.onHand')}</dt>
          <dd>{batch.onHand}</dd>
        </div>
      </dl>

      <h2 id="history-title">{t('batches.history')}</h2>
      {batch.history.length === 0 ? (
        <p className="muted">{t('batches.noHistory')}</p>
      ) : (
        <table aria-labelledby="history-title">
          <thead>
            <tr>
              <th scope="col">{t('batches.when')}</th>
              <th scope="col">{t('batches.action')}</th>
              <th scope="col">{t('batches.reason')}</th>
              <th scope="col">{t('batches.reference')}</th>
              <th scope="col">{t('batches.by')}</th>
            </tr>
          </thead>
          <tbody>
            {batch.history.map((event, index) => (
              <tr key={index}>
                <td>
                  <DateText value={event.at.slice(0, 10)} />
                </td>
                <td>
                  {t(`batches.actions.${event.action}`)}
                  {event.recall && (
                    <>
                      {' '}
                      <Link to={`/recalls/${event.recall.id}`}>{event.recall.number}</Link>
                    </>
                  )}
                </td>
                <td>{event.reason}</td>
                <td>{event.reference ?? none}</td>
                <td>{event.by ?? none}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2 id="stock-title">{t('batches.whereNow')}</h2>
      {batch.stock.length === 0 ? (
        <p className="muted">{t('batches.noStock')}</p>
      ) : (
        <table aria-labelledby="stock-title">
          <thead>
            <tr>
              <th scope="col">{t('batches.location')}</th>
              <th scope="col">{t('batches.quantity')}</th>
            </tr>
          </thead>
          <tbody>
            {batch.stock.map((line) => (
              <tr key={`${line.lotId}-${line.location.id}`}>
                <td>{localName(line.location, language)}</td>
                <td>{line.quantity}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2 id="lots-title">{t('batches.cameFrom')}</h2>
      {batch.lots.length === 0 ? (
        <p className="muted">{t('batches.noLots')}</p>
      ) : (
        <table aria-labelledby="lots-title">
          <thead>
            <tr>
              <th scope="col">{t('batches.received')}</th>
              <th scope="col">{t('batches.source')}</th>
              <th scope="col">{t('batches.document')}</th>
              <th scope="col">{t('batches.onHand')}</th>
            </tr>
          </thead>
          <tbody>
            {batch.lots.map((lot) => (
              <tr key={lot.lotId}>
                <td>
                  <DateText value={lot.receivedAt.slice(0, 10)} />
                </td>
                <td>{t(`batches.sources.${lot.source}`)}</td>
                <td>
                  <DocumentLink document={lot.document} />
                </td>
                <td>{lot.onHand}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2 id="movements-title">{t('batches.wentTo')}</h2>
      <table aria-labelledby="movements-title">
        <thead>
          <tr>
            <th scope="col">{t('batches.date')}</th>
            <th scope="col">{t('batches.movement')}</th>
            <th scope="col">{t('batches.location')}</th>
            <th scope="col">{t('batches.quantity')}</th>
            <th scope="col">{t('batches.document')}</th>
          </tr>
        </thead>
        <tbody>
          {batch.movements.map((movement, index) => (
            <tr key={index}>
              <td>
                <DateText value={movement.businessDate} />
              </td>
              <td>{t(`batches.movements.${movement.movementType}`, { defaultValue: movement.movementType })}</td>
              <td>{localName(movement.location, language)}</td>
              <td>{movement.quantity > 0 ? `+${movement.quantity}` : movement.quantity}</td>
              <td>
                <DocumentLink document={movement.document} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
