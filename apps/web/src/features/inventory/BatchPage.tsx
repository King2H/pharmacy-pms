import { formatExpiry, type Batch } from '@pms/shared';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import {
  Button,
  DetailList,
  EmptyState,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import {
  fieldHint,
  fieldLabel,
  fieldStack,
  formAlert,
  formGrid,
  formPanel,
  sectionHeading,
  textLink,
} from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <p className="mt-0 mb-2 flex flex-wrap items-center gap-x-1 text-body">
          <Link to="/batches" className={`inline-flex min-h-control items-center gap-1 ${textLink}`}>
            <ArrowLeft aria-hidden="true" size={18} />
            <span>{t('batches.backToList')}</span>
          </Link>
          {' · '}
          <Link to={`/batches/${batch.id}/sales`} className={textLink}>
            {t('batchTrace.salesLink')}
          </Link>
        </p>
        <PageHeader
          title={
            <span id="page-title">
              {t('batches.batchTitle', { batchNo: batch.batchNo, product: batch.product.brandName })}
            </span>
          }
          actions={
            permissions.includes('batches.block') &&
            action &&
            !open && <Button onClick={() => setOpen(true)}>{t(`batches.${action}`)}</Button>
          }
        />
        {change.error && (
          <p role="alert" className={formAlert}>
            {errorMessage(t, change.error)}
          </p>
        )}
        {correcting && <CorrectionForm batch={batch} lot={correcting} onClose={() => setCorrecting(null)} />}
        {open && action && (
          <form
            className={formPanel}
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
            <p className="mt-0 mb-4 text-body text-text-muted">{t(`batches.${action}Explain`)}</p>
            <div className={`${formGrid} mb-4`}>
              <div className={fieldStack}>
                <label htmlFor="batch-reason" className={fieldLabel}>
                  {t('batches.reason')}
                </label>
                <Input
                  id="batch-reason"
                  maxLength={500}
                  autoFocus
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </div>
              <div className={fieldStack}>
                <label htmlFor="batch-reference" className={fieldLabel}>
                  {t('batches.reference')}
                </label>
                <Input
                  id="batch-reference"
                  maxLength={100}
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                variant={action === 'block' ? 'danger' : 'primary'}
                disabled={!reason.trim() || change.isPending}
              >
                {t(`batches.confirm.${action}`)}
              </Button>
              <Button onClick={() => setOpen(false)}>{t('transfers.keep')}</Button>
            </div>
          </form>
        )}
        <DetailList
          items={[
            { label: t('batches.status'), value: t(`batches.statuses.${batch.status}`) },
            { label: t('batches.product'), value: `${batch.product.brandName} (${batch.product.internalCode})` },
            {
              label: t('batches.expiry'),
              value: formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision }),
            },
            { label: t('batches.mfgDate'), value: batch.mfgDate ? <DateText value={batch.mfgDate} /> : none },
            { label: t('batches.onHand'), value: batch.onHand },
          ]}
        />

        {batch.history.length === 0 ? (
          <>
            <h2 className={sectionHeading}>{t('batches.history')}</h2>
            <EmptyState message={t('batches.noHistory')} />
          </>
        ) : (
          <Table caption={t('batches.history')}>
            <thead>
              <tr>
                <Th>{t('batches.when')}</Th>
                <Th>{t('batches.action')}</Th>
                <Th>{t('batches.reason')}</Th>
                <Th>{t('batches.reference')}</Th>
                <Th>{t('batches.by')}</Th>
              </tr>
            </thead>
            <tbody>
              {batch.history.map((event, index) => (
                <tr key={index}>
                  <Td>
                    <DateText value={event.at.slice(0, 10)} />
                  </Td>
                  <Td>
                    {t(`batches.actions.${event.action}`)}
                    {event.recall && (
                      <>
                        {' '}
                        <Link to={`/recalls/${event.recall.id}`} className={textLink}>
                          {event.recall.number}
                        </Link>
                      </>
                    )}
                  </Td>
                  <Td>{event.reason}</Td>
                  <Td>{event.reference ?? none}</Td>
                  <Td>{event.by ?? none}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}

        {batch.stock.length === 0 ? (
          <>
            <h2 className={sectionHeading}>{t('batches.whereNow')}</h2>
            <EmptyState message={t('batches.noStock')} />
          </>
        ) : (
          <Table caption={t('batches.whereNow')}>
            <thead>
              <tr>
                <Th>{t('batches.location')}</Th>
                <Th numeric>{t('batches.quantity')}</Th>
              </tr>
            </thead>
            <tbody>
              {batch.stock.map((line) => (
                <tr key={`${line.lotId}-${line.location.id}`}>
                  <Td>{localName(line.location, language)}</Td>
                  <Td numeric>{line.quantity}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}

        {batch.lots.length === 0 ? (
          <>
            <h2 className={sectionHeading}>{t('batches.cameFrom')}</h2>
            <EmptyState message={t('batches.noLots')} />
          </>
        ) : (
          <Table caption={t('batches.cameFrom')}>
            <thead>
              <tr>
                <Th>{t('batches.received')}</Th>
                <Th>{t('batches.source')}</Th>
                <Th>{t('batches.document')}</Th>
                <Th numeric>{t('batches.onHand')}</Th>
                {canCorrect && <Th aria-label={t('batchCorrection.correct')} />}
              </tr>
            </thead>
            <tbody>
              {batch.lots.map((lot) => (
                <tr key={lot.lotId}>
                  <Td>
                    <DateText value={lot.receivedAt.slice(0, 10)} />
                  </Td>
                  <Td>{t(`batches.sources.${lot.source}`)}</Td>
                  <Td>
                    <DocumentLink document={lot.document} />
                  </Td>
                  <Td numeric>{lot.onHand}</Td>
                  {canCorrect && (
                    <Td>
                      {correctable(batch, lot) && correcting?.lotId !== lot.lotId && (
                        <Button variant="quiet" onClick={() => setCorrecting(lot)}>
                          {t('batchCorrection.correct')}
                        </Button>
                      )}
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        )}

        <Table caption={t('batches.wentTo')}>
          <thead>
            <tr>
              <Th>{t('batches.date')}</Th>
              <Th>{t('batches.movement')}</Th>
              <Th>{t('batches.location')}</Th>
              <Th numeric>{t('batches.quantity')}</Th>
              <Th>{t('batches.document')}</Th>
            </tr>
          </thead>
          <tbody>
            {batch.movements.map((movement, index) => (
              <tr key={index}>
                <Td>
                  <DateText value={movement.businessDate} />
                </Td>
                <Td>{t(`batches.movements.${movement.movementType}`, { defaultValue: movement.movementType })}</Td>
                <Td>{localName(movement.location, language)}</Td>
                <Td numeric>{movement.quantity > 0 ? `+${movement.quantity}` : movement.quantity}</Td>
                <Td>
                  <DocumentLink document={movement.document} />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </section>
    </PageContainer>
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
      className={formPanel}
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
      <h2 id="correction-title" className={sectionHeading}>
        {t('batchCorrection.formTitle', { document: lot.document.number ?? t(`batches.sources.${lot.source}`) })}
      </h2>
      <p className="mt-0 mb-4 text-body text-text-muted">{t('batchCorrection.explain', { count: lot.onHand })}</p>
      {correct.error && (
        <p role="alert" className={formAlert}>
          {errorMessage(t, correct.error)}
        </p>
      )}
      <div className={`${formGrid} mb-4`}>
        <div className={fieldStack}>
          <label htmlFor="correction-batch" className={fieldLabel}>
            {t('batchCorrection.batchNo')}
          </label>
          <Input
            id="correction-batch"
            maxLength={40}
            autoFocus
            value={batchNo}
            onChange={(event) => setBatchNo(event.target.value)}
          />
        </div>
        <div className={fieldStack}>
          <label htmlFor="correction-expiry" className={fieldLabel}>
            {t('batchCorrection.expiry')}
          </label>
          <Input
            id="correction-expiry"
            maxLength={10}
            aria-describedby="correction-expiry-hint"
            value={expiry}
            onChange={(event) => setExpiry(event.target.value)}
          />
          <small id="correction-expiry-hint" className={fieldHint}>
            {t('batchCorrection.expiryHint')}
          </small>
        </div>
        <div className={`${fieldStack} sm:col-span-2`}>
          <label htmlFor="correction-reason" className={fieldLabel}>
            {t('batchCorrection.reason')}
          </label>
          <Input
            id="correction-reason"
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={!ready || correct.isPending}>
          {t('batchCorrection.submit')}
        </Button>
        <Button onClick={onClose}>{t('transfers.keep')}</Button>
      </div>
    </form>
  );
}
