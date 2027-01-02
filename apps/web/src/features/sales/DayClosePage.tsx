import type { DayReport } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { unitName } from '../catalogue/index.js';
import { useBirr } from '../shifts/index.js';
import { useCloseDay, useDayReport } from './queries.js';
import {
  DocumentDetails,
  DocumentHeader,
  DocumentTable,
  DocumentTd,
  DocumentTh,
  documentHeading,
  documentQuiet,
  documentText,
  documentTotalRow,
} from '../../components/PrintedDocument.js';
import { Button, PageContainer, Textarea } from '../../components/ui/index.js';
import { fieldLabel, fieldStack, formAlert, formPanel, sectionHeading } from '../../components/ui/styles.js';

/**
 * `/day-close`: a business day's report and, for a manager, its close (#94, FR-FIN-2). The report is read from the
 * day's documents: sales, voids and returns, what each payment method took and gave back, every mobile money, bank
 * and card reference to match against statements, and each shift's cash. Closing locks the day: what comes later is
 * dated the next day. The report prints on A4. The day is in the address, so a report can be bookmarked.
 */
export function DayClosePage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const date = params.get('date');
  const report = useDayReport(date);
  const pick = (value: string | null) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set('date', value);
        else next.delete('date');
        return next;
      },
      { replace: true },
    );
  return (
    <PageContainer>
      <article className="printed-document" aria-labelledby="page-title">
        <div className="mb-4 max-w-xs print:hidden" role="search" aria-label={t('dayClose.pickDay')}>
          <DateField label={t('dayClose.day')} value={date} onChange={pick} />
        </div>
        <QueryState query={report}>{(day) => <DayView day={day} />}</QueryState>
      </article>
    </PageContainer>
  );
}

function DayView({ day }: { day: DayReport }) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const { permissions } = useSignedIn();
  const name = (method: DayReport['methods'][number]['method']) => unitName(method, i18n.language);
  return (
    <>
      <DocumentHeader
        id="page-title"
        title={
          <>
            {t('dayClose.title')} <DateText value={day.businessDate} />
          </>
        }
        actions={<Button onClick={() => window.print()}>{t('dayClose.print')}</Button>}
      />
      <p role="status" className={documentText}>
        {day.status === 'open'
          ? t('dayClose.open')
          : day.close
            ? t('dayClose.closedBy', { name: day.close.closedBy.name })
            : t('dayClose.lockedWith')}
        {day.close?.note && ` · ${day.close.note}`}
      </p>

      <DocumentDetails
        items={[
          ...(['sales', 'voids', 'returns'] as const).map((kind) => ({
            label: t(`dayClose.${kind}`),
            value: t('dayClose.counted', { count: day[kind].count, total: birr(day[kind].total) }),
          })),
          day.lateEntries.count > 0 && {
            label: t('dayClose.lateEntries'),
            value: t('dayClose.counted', { count: day.lateEntries.count, total: birr(day.lateEntries.total) }),
          },
        ]}
      />

      <h2 className={documentHeading}>{t('dayClose.methods')}</h2>
      {day.methods.length === 0 ? (
        <p className={documentQuiet}>{t('dayClose.nothing')}</p>
      ) : (
        <DocumentTable>
          <thead>
            <tr>
              <DocumentTh>{t('dayClose.method')}</DocumentTh>
              <DocumentTh numeric>{t('dayClose.taken')}</DocumentTh>
              <DocumentTh numeric>{t('dayClose.refunded')}</DocumentTh>
              <DocumentTh numeric>{t('dayClose.received')}</DocumentTh>
              <DocumentTh numeric>{t('dayClose.net')}</DocumentTh>
            </tr>
          </thead>
          <tbody>
            {day.methods.map((row) => (
              <tr key={row.method.id}>
                <DocumentTh scope="row">{name(row.method)}</DocumentTh>
                <DocumentTd numeric>{birr(row.taken)}</DocumentTd>
                <DocumentTd numeric>{birr(row.refunded)}</DocumentTd>
                <DocumentTd numeric>{birr(row.received)}</DocumentTd>
                <DocumentTd numeric>{birr(row.net)}</DocumentTd>
              </tr>
            ))}
          </tbody>
        </DocumentTable>
      )}

      <h2 className={documentHeading}>{t('dayClose.references')}</h2>
      {day.references.length === 0 ? (
        <p className={documentQuiet}>{t('dayClose.noReferences')}</p>
      ) : (
        <DocumentTable>
          <thead>
            <tr>
              <DocumentTh>{t('dayClose.method')}</DocumentTh>
              <DocumentTh>{t('dayClose.document')}</DocumentTh>
              <DocumentTh>{t('dayClose.reference')}</DocumentTh>
              <DocumentTh>{t('dayClose.payer')}</DocumentTh>
              <DocumentTh numeric>{t('dayClose.amount')}</DocumentTh>
            </tr>
          </thead>
          <tbody>
            {day.references.map((row) => (
              <tr key={`${row.kind}-${row.number}-${row.reference}`}>
                <DocumentTd>{name(row.method)}</DocumentTd>
                <DocumentTd>
                  {t(`dayClose.kinds.${row.kind}`)} <code>{row.number}</code>
                </DocumentTd>
                <DocumentTd>
                  <code>{row.reference}</code>
                </DocumentTd>
                <DocumentTd>{row.payer ?? '—'}</DocumentTd>
                <DocumentTd numeric>{birr(row.amount)}</DocumentTd>
              </tr>
            ))}
          </tbody>
        </DocumentTable>
      )}

      <CustomerPayments day={day} name={name} />

      <h2 className={documentHeading}>{t('dayClose.shifts')}</h2>
      {day.shifts.length === 0 ? (
        <p className={documentQuiet}>{t('dayClose.noShifts')}</p>
      ) : (
        <DocumentTable>
          <thead>
            <tr>
              <DocumentTh>{t('dayClose.shift')}</DocumentTh>
              <DocumentTh>{t('dayClose.cashier')}</DocumentTh>
              <DocumentTh>{t('dayClose.drawer')}</DocumentTh>
              <DocumentTh numeric>{t('dayClose.expected')}</DocumentTh>
              <DocumentTh numeric>{t('dayClose.countedCash')}</DocumentTh>
              <DocumentTh numeric>{t('dayClose.variance')}</DocumentTh>
            </tr>
          </thead>
          <tbody>
            {day.shifts.map((shift) => (
              <tr key={shift.id}>
                <DocumentTh scope="row">
                  <code>{shift.number}</code>
                  {shift.status === 'open' && ` · ${t('dayClose.stillOpen')}`}
                </DocumentTh>
                <DocumentTd>{shift.cashier.name}</DocumentTd>
                <DocumentTd>{shift.drawer}</DocumentTd>
                <DocumentTd numeric>{shift.expectedCash === null ? '—' : birr(shift.expectedCash)}</DocumentTd>
                <DocumentTd numeric>{shift.countedCash === null ? '—' : birr(shift.countedCash)}</DocumentTd>
                <DocumentTd numeric>{shift.variance === null ? '—' : birr(shift.variance)}</DocumentTd>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className={documentTotalRow}>
              <DocumentTh scope="row" colSpan={3}>
                {t('dayClose.cashTotal')}
              </DocumentTh>
              <DocumentTd numeric>{birr(day.cash.expected)}</DocumentTd>
              <DocumentTd numeric>{birr(day.cash.counted)}</DocumentTd>
              <DocumentTd numeric>{birr(day.cash.variance)}</DocumentTd>
            </tr>
          </tfoot>
        </DocumentTable>
      )}

      {day.status === 'open' && permissions.includes('day.close') && <CloseDayForm day={day} />}
    </>
  );
}

function CloseDayForm({ day }: { day: DayReport }) {
  const { t } = useTranslation();
  const close = useCloseDay();
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const open = day.shifts.filter((shift) => shift.status === 'open');
  const refusal =
    close.error instanceof ApiError && close.error.code === 'DAY_NOT_CLOSABLE'
      ? t(`dayClose.refused.${String(close.error.details.reason)}`, {
          shifts: ((close.error.details.shifts as string[] | undefined) ?? []).join(', '),
        })
      : null;
  return (
    <section className="mt-6 print:hidden" aria-labelledby="close-title">
      <h2 id="close-title" className={sectionHeading}>
        {t('dayClose.closeTitle')}
      </h2>
      {open.length > 0 ? (
        <p role="alert" className={formAlert}>
          {t('dayClose.refused.open_shifts', { shifts: open.map((shift) => shift.number).join(', ') })}
        </p>
      ) : (
        <form
          className={`${formPanel} flex max-w-2xl flex-col gap-4`}
          onSubmit={(event) => {
            event.preventDefault();
            if (!confirming) {
              setConfirming(true);
              return;
            }
            close.mutate({ businessDate: day.businessDate, note: note.trim() || null });
          }}
        >
          <div className={fieldStack}>
            <label htmlFor="day-close-note" className={fieldLabel}>
              {t('dayClose.note')}
            </label>
            <Textarea
              id="day-close-note"
              value={note}
              maxLength={500}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          {confirming && (
            <p role="alert" className="m-0 text-body font-semibold text-warning">
              {t('dayClose.confirm')}
            </p>
          )}
          {close.error && (
            <p role="alert" className={`${formAlert} mb-0`}>
              {refusal ?? errorMessage(t, close.error)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={close.isPending}>
              {t(confirming ? 'dayClose.closeConfirmed' : 'dayClose.close')}
            </Button>
            {confirming && <Button onClick={() => setConfirming(false)}>{t('dayClose.cancel')}</Button>}
          </div>
        </form>
      )}
    </section>
  );
}

/** What credit customers paid back that day (#128), each payment with its reference and payer. */
function CustomerPayments({
  day,
  name,
}: {
  day: DayReport;
  name: (method: DayReport['methods'][number]['method']) => string;
}) {
  const { t } = useTranslation();
  const birr = useBirr();
  const { received, voided, payments } = day.customerPayments;
  return (
    <>
      <h2 className={documentHeading}>{t('dayClose.customerPayments')}</h2>
      {payments.length === 0 && voided.count === 0 ? (
        <p className={documentQuiet}>{t('dayClose.noCustomerPayments')}</p>
      ) : (
        <>
          <DocumentDetails
            items={[
              {
                label: t('dayClose.paymentsReceived'),
                value: t('dayClose.counted', { count: received.count, total: birr(received.total) }),
              },
              {
                label: t('dayClose.paymentsVoided'),
                value: t('dayClose.counted', { count: voided.count, total: birr(voided.total) }),
              },
            ]}
          />
          <DocumentTable label={t('dayClose.customerPayments')}>
            <thead>
              <tr>
                <DocumentTh>{t('dayClose.document')}</DocumentTh>
                <DocumentTh>{t('dayClose.customer')}</DocumentTh>
                <DocumentTh>{t('dayClose.method')}</DocumentTh>
                <DocumentTh>{t('dayClose.reference')}</DocumentTh>
                <DocumentTh>{t('dayClose.payer')}</DocumentTh>
                <DocumentTh numeric>{t('dayClose.amount')}</DocumentTh>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <DocumentTd>
                    <code>{payment.number}</code>
                    {payment.status === 'voided' && ` · ${t('dayClose.voided')}`}
                  </DocumentTd>
                  <DocumentTd>
                    {payment.customer.name} <span className="text-text-muted">{payment.customer.code}</span>
                  </DocumentTd>
                  <DocumentTd>{name(payment.method)}</DocumentTd>
                  <DocumentTd>{payment.reference ? <code>{payment.reference}</code> : '—'}</DocumentTd>
                  <DocumentTd>{payment.payer ?? '—'}</DocumentTd>
                  <DocumentTd numeric>{birr(payment.amount)}</DocumentTd>
                </tr>
              ))}
            </tbody>
          </DocumentTable>
        </>
      )}
    </>
  );
}
