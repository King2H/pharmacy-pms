import {
  ageOn,
  ATTACHMENT_MEDIA_TYPES,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_RECORD,
  type Prescription,
  type PrescriptionItem,
} from '@pms/shared';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { today } from '../../lib/dates.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { localName } from '../catalogue/index.js';
import { prescriptionsApi } from './api.js';
import { StateBadge } from './StateBadge.js';
import { useAttachFile, useCancelPrescription, usePrescription } from './queries.js';

/** `/prescriptions/:id`: one prescription, what is left of each item, and the photos of the paper. */
export function PrescriptionPage() {
  const { id } = useParams();
  const prescription = usePrescription(id);
  return <QueryState query={prescription}>{(rx) => <PrescriptionView rx={rx} />}</QueryState>;
}

function PrescriptionView({ rx }: { rx: Prescription }) {
  const { t } = useTranslation();
  const canManage = useSignedIn().permissions.includes('patients.manage');
  const justEntered = (useLocation().state as { entered?: boolean } | null)?.entered === true;
  const nothingGiven = rx.items.every((item) => item.dispensedQuantity === 0);
  const live = rx.state !== 'cancelled' && rx.state !== 'dispensed';
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/prescriptions">{t('prescriptions.backToRegister')}</Link>
      </p>
      <div className="page-head">
        <h1 id="page-title">{t('prescriptions.viewTitle', { number: rx.number })}</h1>
        {canManage && rx.state !== 'cancelled' && nothingGiven && (
          <Link className="button" to={`/prescriptions/${rx.id}/edit`}>
            {t('prescriptions.correct')}
          </Link>
        )}
      </div>
      {justEntered && (
        <p role="status" className="notice">
          {t('prescriptions.enteredAttach')}
        </p>
      )}
      <dl className="details">
        <Fact label={t('prescriptions.state')}>
          <StateBadge state={rx.state} />
        </Fact>
        <Fact label={t('prescriptions.patient')}>
          {rx.patient.fullName} <span className="muted">{rx.patient.code}</span> ·{' '}
          {t(`patients.sexes.${rx.patient.sex}`)} ·{' '}
          {t('patients.ageYears', { count: ageOn(rx.patient.birthDate, today()) })}
        </Fact>
        <Fact label={t('prescriptions.prescriber')}>
          {rx.prescriber.fullName}
          {rx.prescriber.licenceNumber && <span className="muted"> {rx.prescriber.licenceNumber}</span>}
        </Fact>
        <Fact label={t('prescriptions.facility')}>
          {rx.facility ? [rx.facility.name, rx.facility.town].filter(Boolean).join(', ') : t('common.none')}
        </Fact>
        <Fact label={t('prescriptions.kind')}>
          {t(`prescriptions.kinds.${rx.kind}`)}
          {rx.serialNumber && (
            <>
              {' · '}
              {t('prescriptions.serialNumber')} <code>{rx.serialNumber}</code>
            </>
          )}
        </Fact>
        <Fact label={t('prescriptions.issueDate')}>
          <DateText value={rx.issueDate} />
        </Fact>
        <Fact label={t('prescriptions.validUntil')}>
          <DateText value={rx.validUntil} />
        </Fact>
        <Fact label={t('prescriptions.enteredBy')}>
          {rx.createdBy ?? t('common.none')} · <DateText value={rx.createdAt} dateTime /> · {rx.branch.code}
        </Fact>
        {rx.notes && <Fact label={t('prescriptions.notes')}>{rx.notes}</Fact>}
      </dl>
      {rx.patient.allergies && (
        <p className="notice" role="note">
          <strong>{t('prescriptions.allergies')}:</strong> {rx.patient.allergies}
        </p>
      )}
      {rx.cancellation && (
        <p className="notice" role="note">
          {t('prescriptions.cancelledNote', { by: rx.cancellation.by ?? '', reason: rx.cancellation.reason })}{' '}
          <DateText value={rx.cancellation.at} dateTime />
        </p>
      )}

      <h2 id="items-title">{t('prescriptions.itemsTitle')}</h2>
      <ItemsTable items={rx.items} />

      <Attachments rx={rx} canAttach={canManage && rx.state !== 'cancelled'} />

      {canManage && live && <CancelForm rx={rx} partly={!nothingGiven} />}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function ItemsTable({ items }: { items: PrescriptionItem[] }) {
  const { t, i18n } = useTranslation();
  return (
    <table aria-labelledby="items-title">
      <thead>
        <tr>
          <th scope="col">{t('prescriptions.medicine')}</th>
          <th scope="col">{t('prescriptions.directions')}</th>
          <th scope="col">{t('prescriptions.quantity')}</th>
          <th scope="col">{t('prescriptions.refills')}</th>
          <th scope="col">{t('prescriptions.dispensed')}</th>
          <th scope="col">{t('prescriptions.balance')}</th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr key={item.id}>
            <td>
              {item.generic ? (
                <>
                  {item.generic.innName} <span className="muted">{t('prescriptions.anyBrand')}</span>
                </>
              ) : (
                <>
                  {item.product?.brandName} <span className="muted">{item.product?.internalCode}</span>
                </>
              )}
            </td>
            <td>
              {[item.dose, item.frequency, item.duration, item.route && localName(item.route, i18n.language)]
                .filter(Boolean)
                .join(' · ') || t('common.none')}
              {item.instructions && <div className="muted">{item.instructions}</div>}
            </td>
            <td>{item.quantity}</td>
            <td>{item.refills}</td>
            <td>{item.dispensedQuantity}</td>
            <td>{item.balance}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const ACCEPT = ATTACHMENT_MEDIA_TYPES.join(',');

function Attachments({ rx, canAttach }: { rx: Prescription; canAttach: boolean }) {
  const { t } = useTranslation();
  const inputId = useId();
  const attach = useAttachFile(rx.id);
  const [tooLarge, setTooLarge] = useState(false);
  const full = rx.attachments.length >= MAX_ATTACHMENTS_PER_RECORD;
  return (
    <>
      <h2 id="attachments-title">{t('prescriptions.attachmentsTitle')}</h2>
      {rx.attachments.length === 0 ? (
        <p className="muted">{t('prescriptions.noAttachments')}</p>
      ) : (
        <ul className="attachments" aria-labelledby="attachments-title">
          {rx.attachments.map((file) => {
            const url = prescriptionsApi.fileUrl(rx.id, file.id);
            return (
              <li key={file.id}>
                <a href={url} target="_blank" rel="noreferrer">
                  {file.mediaType === 'application/pdf' ? (
                    file.fileName
                  ) : (
                    <img src={url} alt={t('prescriptions.photoOf', { name: file.fileName })} />
                  )}
                </a>
                <div className="muted">
                  <DateText value={file.createdAt} dateTime />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {canAttach && !full && (
        <div className="field">
          <label htmlFor={inputId}>{t('prescriptions.attach')}</label>
          <input
            id={inputId}
            type="file"
            accept={ACCEPT}
            capture="environment"
            aria-describedby={`${inputId}-hint`}
            disabled={attach.isPending}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              setTooLarge(file.size > MAX_ATTACHMENT_BYTES);
              if (file.size <= MAX_ATTACHMENT_BYTES) attach.mutate(file);
            }}
          />
          <p id={`${inputId}-hint`} className="field-hint">
            {t('prescriptions.attachHint')}
          </p>
          {attach.isPending && <p role="status">{t('prescriptions.uploading')}</p>}
          {(tooLarge || attach.error != null) && (
            <p role="alert" className="form-error">
              {tooLarge ? t('prescriptions.fileTooLarge') : errorMessage(t, attach.error)}
            </p>
          )}
        </div>
      )}
    </>
  );
}

function CancelForm({ rx, partly }: { rx: Prescription; partly: boolean }) {
  const { t } = useTranslation();
  const cancel = useCancelPrescription(rx.id);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const reasonId = useId();
  if (!open) {
    return (
      <p>
        <button type="button" className="danger" onClick={() => setOpen(true)}>
          {partly ? t('prescriptions.cancelRest') : t('prescriptions.cancel')}
        </button>
      </p>
    );
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (reason.trim() === '') return;
    cancel.mutate({ reason: reason.trim() }, { onSuccess: () => setOpen(false) });
  };
  return (
    <form onSubmit={submit} aria-label={t('prescriptions.cancel')} noValidate>
      {cancel.error != null && (
        <p role="alert" className="form-error">
          {errorMessage(t, cancel.error)}
        </p>
      )}
      <div className="field">
        <label htmlFor={reasonId}>{t('prescriptions.cancelReason')}</label>
        <textarea
          id={reasonId}
          rows={2}
          maxLength={500}
          autoFocus
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <p>
        <button type="submit" className="danger" disabled={cancel.isPending || reason.trim() === ''}>
          {partly ? t('prescriptions.cancelRest') : t('prescriptions.cancel')}
        </button>{' '}
        <button type="button" onClick={() => setOpen(false)}>
          {t('prescriptions.keep')}
        </button>
      </p>
    </form>
  );
}
