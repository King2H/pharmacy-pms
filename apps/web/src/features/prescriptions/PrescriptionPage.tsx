import { ageOn, type Prescription, type PrescriptionItem } from '@pms/shared';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useParams } from 'react-router';
import { AttachmentList } from '../../components/AttachmentList.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import {
  Button,
  ButtonLink,
  DetailList,
  Notice,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
  Textarea,
} from '../../components/ui/index.js';
import { fieldLabel, fieldStack, formAlert, formPanel } from '../../components/ui/styles.js';
import { today } from '../../lib/dates.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { localName } from '../catalogue/index.js';
import { AllergySummary } from '../patients/index.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/prescriptions', label: t('prescriptions.backToRegister') }}
          title={<span id="page-title">{t('prescriptions.viewTitle', { number: rx.number })}</span>}
          actions={
            canManage &&
            rx.state !== 'cancelled' &&
            nothingGiven && <ButtonLink to={`/prescriptions/${rx.id}/edit`}>{t('prescriptions.correct')}</ButtonLink>
          }
        />
        {justEntered && <Notice tone="success">{t('prescriptions.enteredAttach')}</Notice>}
        <DetailList
          items={[
            { label: t('prescriptions.state'), value: <StateBadge state={rx.state} /> },
            {
              label: t('prescriptions.patient'),
              value: (
                <>
                  {rx.patient.fullName} <span className="text-text-muted">{rx.patient.code}</span> ·{' '}
                  {t(`patients.sexes.${rx.patient.sex}`)} ·{' '}
                  {t('patients.ageYears', { count: ageOn(rx.patient.birthDate, today()) })}
                </>
              ),
            },
            {
              label: t('prescriptions.prescriber'),
              value: (
                <>
                  {rx.prescriber.fullName}
                  {rx.prescriber.licenceNumber && (
                    <span className="text-text-muted"> {rx.prescriber.licenceNumber}</span>
                  )}
                </>
              ),
            },
            {
              label: t('prescriptions.facility'),
              value: rx.facility ? [rx.facility.name, rx.facility.town].filter(Boolean).join(', ') : t('common.none'),
            },
            {
              label: t('prescriptions.kind'),
              value: (
                <>
                  {t(`prescriptions.kinds.${rx.kind}`)}
                  {rx.serialNumber && (
                    <>
                      {' · '}
                      {t('prescriptions.serialNumber')} <code>{rx.serialNumber}</code>
                    </>
                  )}
                </>
              ),
            },
            { label: t('prescriptions.issueDate'), value: <DateText value={rx.issueDate} /> },
            { label: t('prescriptions.validUntil'), value: <DateText value={rx.validUntil} /> },
            {
              label: t('prescriptions.enteredBy'),
              value: (
                <>
                  {rx.createdBy ?? t('common.none')} · <DateText value={rx.createdAt} dateTime /> · {rx.branch.code}
                </>
              ),
            },
            rx.notes ? { label: t('prescriptions.notes'), value: rx.notes } : null,
          ]}
        />
        <AllergySummary record={rx.patient.allergyRecord} earlierNotes={rx.patient.earlierAllergyNotes} />
        {rx.cancellation && (
          <Notice tone="warning" standing>
            {t('prescriptions.cancelledNote', { by: rx.cancellation.by ?? '', reason: rx.cancellation.reason })}{' '}
            <DateText value={rx.cancellation.at} dateTime />
          </Notice>
        )}

        <ItemsTable items={rx.items} />

        <Attachments rx={rx} canAttach={canManage && rx.state !== 'cancelled'} />

        {canManage && live && <CancelForm rx={rx} partly={!nothingGiven} />}
      </section>
    </PageContainer>
  );
}

function ItemsTable({ items }: { items: PrescriptionItem[] }) {
  const { t, i18n } = useTranslation();
  return (
    <Table caption={t('prescriptions.itemsTitle')}>
      <thead>
        <tr>
          <Th>{t('prescriptions.medicine')}</Th>
          <Th>{t('prescriptions.directions')}</Th>
          <Th numeric>{t('prescriptions.quantity')}</Th>
          <Th numeric>{t('prescriptions.refills')}</Th>
          <Th numeric>{t('prescriptions.dispensed')}</Th>
          <Th numeric>{t('prescriptions.balance')}</Th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr key={item.id}>
            <Td>
              {item.generic ? (
                <>
                  {item.generic.innName} <span className="text-text-muted">{t('prescriptions.anyBrand')}</span>
                </>
              ) : (
                <>
                  {item.product?.brandName} <span className="text-text-muted">{item.product?.internalCode}</span>
                </>
              )}
            </Td>
            <Td>
              {[item.dose, item.frequency, item.duration, item.route && localName(item.route, i18n.language)]
                .filter(Boolean)
                .join(' · ') || t('common.none')}
              {item.instructions && <div className="text-text-muted">{item.instructions}</div>}
            </Td>
            <Td numeric>{item.quantity}</Td>
            <Td numeric>{item.refills}</Td>
            <Td numeric>{item.dispensedQuantity}</Td>
            <Td numeric>{item.balance}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function Attachments({ rx, canAttach }: { rx: Prescription; canAttach: boolean }) {
  const { t } = useTranslation();
  const attach = useAttachFile(rx.id);
  return (
    <AttachmentList
      attachments={rx.attachments}
      fileUrl={(attachmentId) => prescriptionsApi.fileUrl(rx.id, attachmentId)}
      canAttach={canAttach}
      upload={attach}
      texts={{
        title: t('prescriptions.attachmentsTitle'),
        none: t('prescriptions.noAttachments'),
        attach: t('prescriptions.attach'),
        hint: t('prescriptions.attachHint'),
        uploading: t('prescriptions.uploading'),
        tooLarge: t('prescriptions.fileTooLarge'),
        photoOf: (name) => t('prescriptions.photoOf', { name }),
      }}
    />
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
      <div className="mt-6">
        <Button variant="danger" onClick={() => setOpen(true)}>
          {partly ? t('prescriptions.cancelRest') : t('prescriptions.cancel')}
        </Button>
      </div>
    );
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (reason.trim() === '') return;
    cancel.mutate({ reason: reason.trim() }, { onSuccess: () => setOpen(false) });
  };
  return (
    <form
      onSubmit={submit}
      aria-label={t('prescriptions.cancel')}
      noValidate
      className={`${formPanel} mt-6 flex max-w-xl flex-col gap-4`}
    >
      {cancel.error != null && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {errorMessage(t, cancel.error)}
        </p>
      )}
      <div className={fieldStack}>
        <label htmlFor={reasonId} className={fieldLabel}>
          {t('prescriptions.cancelReason')}
        </label>
        <Textarea
          id={reasonId}
          rows={2}
          maxLength={500}
          autoFocus
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="danger" disabled={cancel.isPending || reason.trim() === ''}>
          {partly ? t('prescriptions.cancelRest') : t('prescriptions.cancel')}
        </Button>
        <Button onClick={() => setOpen(false)}>{t('prescriptions.keep')}</Button>
      </div>
    </form>
  );
}
