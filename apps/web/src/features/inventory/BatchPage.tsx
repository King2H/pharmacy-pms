import { formatExpiry, type Batch } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { localName } from '../catalogue/index.js';
import { DocumentLink } from './DocumentLink.js';
import { useBatch, useChangeBatchStatus, useCorrectBatch } from './queries.js';

type BatchLot = Batch['lots'][number];

/** Lots whose batch and expiry were typed in, with stock left, can be corrected (#167); a recalled batch cannot. */
const correctable = (batch: Batch, lot: BatchLot) =>
  (lot.source === 'receipt' || lot.source === 'opening') && lot.onHand > 0 && batch.status !== 'recalled';

/**
 * One batch (#64): its status, block or unblock, and its trace: where it came from and where it went. A lot with a
 * mistyped batch number or expiry is corrected from here (#167).
 */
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
  const [correcting, setCorrecting] = useState<BatchLot | null>(null);
  const canCorrect = permissions.includes('batches.correct');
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
      {correcting && <CorrectionForm batch={batch} lot={correcting} onClose={() => setCorrecting(null)} />}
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
              {canCorrect && <th scope="col" aria-label={t('batchCorrection.correct')} />}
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
                {canCorrect && (
                  <td>
                    {correctable(batch, lot) && correcting?.lotId !== lot.lotId && (
                      <button type="button" onClick={() => setCorrecting(lot)}>
                        {t('batchCorrection.correct')}
                      </button>
                    )}
                  </td>
                )}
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

/** Correct one lot's batch number or expiry to what the packs say (#167); opens the correction when it is posted. */
function CorrectionForm({ batch, lot, onClose }: { batch: Batch; lot: BatchLot; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const correct = useCorrectBatch();
  const [batchNo, setBatchNo] = useState(batch.batchNo);
  const [expiry, setExpiry] = useState(formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision }));
  const [reason, setReason] = useState('');
  const ready = batchNo.trim() !== '' && expiry.trim() !== '' && reason.trim().length >= 3;
  return (
    <form
      className="panel"
      aria-labelledby="correction-title"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        correct.mutate(
          { lotId: lot.lotId, batchNo, expiry, reason: reason.trim() },
          { onSuccess: (correction) => void navigate(`/batch-corrections/${correction.id}`) },
        );
      }}
    >
      <h2 id="correction-title">
        {t('batchCorrection.formTitle', { document: lot.document.number ?? t(`batches.sources.${lot.source}`) })}
      </h2>
      <p className="muted">{t('batchCorrection.explain', { count: lot.onHand })}</p>
      {correct.error && (
        <p role="alert" className="form-error">
          {errorMessage(t, correct.error)}
        </p>
      )}
      <div className="field">
        <label htmlFor="correction-batch">{t('batchCorrection.batchNo')}</label>
        <input
          id="correction-batch"
          maxLength={40}
          autoFocus
          value={batchNo}
          onChange={(event) => setBatchNo(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="correction-expiry">{t('batchCorrection.expiry')}</label>
        <input
          id="correction-expiry"
          maxLength={10}
          aria-describedby="correction-expiry-hint"
          value={expiry}
          onChange={(event) => setExpiry(event.target.value)}
        />
        <small id="correction-expiry-hint" className="muted">
          {t('batchCorrection.expiryHint')}
        </small>
      </div>
      <div className="field">
        <label htmlFor="correction-reason">{t('batchCorrection.reason')}</label>
        <input
          id="correction-reason"
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <button type="submit" className="primary" disabled={!ready || correct.isPending}>
        {t('batchCorrection.submit')}
      </button>{' '}
      <button type="button" onClick={onClose}>
        {t('transfers.keep')}
      </button>
    </form>
  );
}
