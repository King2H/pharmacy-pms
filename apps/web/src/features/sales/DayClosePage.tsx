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
      <div className="page-head">
        <h1 id="page-title">
          {t('dayClose.title')} <DateText value={day.businessDate} />
        </h1>
        <span className="print:hidden">
          <Button onClick={() => window.print()}>{t('dayClose.print')}</Button>
        </span>
      </div>
      <p role="status">
        {day.status === 'open'
          ? t('dayClose.open')
          : day.close
            ? t('dayClose.closedBy', { name: day.close.closedBy.name })
            : t('dayClose.lockedWith')}
        {day.close?.note && ` · ${day.close.note}`}
      </p>

      <dl className="details">
        {(['sales', 'voids', 'returns'] as const).map((kind) => (
          <div key={kind}>
            <dt>{t(`dayClose.${kind}`)}</dt>
            <dd>{t('dayClose.counted', { count: day[kind].count, total: birr(day[kind].total) })}</dd>
          </div>
        ))}
        {day.lateEntries.count > 0 && (
          <div>
            <dt>{t('dayClose.lateEntries')}</dt>
            <dd>{t('dayClose.counted', { count: day.lateEntries.count, total: birr(day.lateEntries.total) })}</dd>
          </div>
        )}
      </dl>

      <h2>{t('dayClose.methods')}</h2>
      {day.methods.length === 0 ? (
        <p className="muted">{t('dayClose.nothing')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('dayClose.method')}</th>
              <th scope="col" className="number">
                {t('dayClose.taken')}
              </th>
              <th scope="col" className="number">
                {t('dayClose.refunded')}
              </th>
              <th scope="col" className="number">
                {t('dayClose.received')}
              </th>
              <th scope="col" className="number">
                {t('dayClose.net')}
              </th>
            </tr>
          </thead>
          <tbody>
            {day.methods.map((row) => (
              <tr key={row.method.id}>
                <th scope="row">{name(row.method)}</th>
                <td className="number">{birr(row.taken)}</td>
                <td className="number">{birr(row.refunded)}</td>
                <td className="number">{birr(row.received)}</td>
                <td className="number">{birr(row.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>{t('dayClose.references')}</h2>
      {day.references.length === 0 ? (
        <p className="muted">{t('dayClose.noReferences')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('dayClose.method')}</th>
              <th scope="col">{t('dayClose.document')}</th>
              <th scope="col">{t('dayClose.reference')}</th>
              <th scope="col">{t('dayClose.payer')}</th>
              <th scope="col" className="number">
                {t('dayClose.amount')}
              </th>
            </tr>
          </thead>
          <tbody>
            {day.references.map((row) => (
              <tr key={`${row.kind}-${row.number}-${row.reference}`}>
                <td>{name(row.method)}</td>
                <td>
                  {t(`dayClose.kinds.${row.kind}`)} <code>{row.number}</code>
                </td>
                <td>
                  <code>{row.reference}</code>
                </td>
                <td>{row.payer ?? '—'}</td>
                <td className="number">{birr(row.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <CustomerPayments day={day} name={name} />

      <h2>{t('dayClose.shifts')}</h2>
      {day.shifts.length === 0 ? (
        <p className="muted">{t('dayClose.noShifts')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('dayClose.shift')}</th>
              <th scope="col">{t('dayClose.cashier')}</th>
              <th scope="col">{t('dayClose.drawer')}</th>
              <th scope="col" className="number">
                {t('dayClose.expected')}
              </th>
              <th scope="col" className="number">
                {t('dayClose.countedCash')}
              </th>
              <th scope="col" className="number">
                {t('dayClose.variance')}
              </th>
            </tr>
          </thead>
          <tbody>
            {day.shifts.map((shift) => (
              <tr key={shift.id}>
                <th scope="row">
                  <code>{shift.number}</code>
                  {shift.status === 'open' && ` · ${t('dayClose.stillOpen')}`}
                </th>
                <td>{shift.cashier.name}</td>
                <td>{shift.drawer}</td>
                <td className="number">{shift.expectedCash === null ? '—' : birr(shift.expectedCash)}</td>
                <td className="number">{shift.countedCash === null ? '—' : birr(shift.countedCash)}</td>
                <td className="number">{shift.variance === null ? '—' : birr(shift.variance)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={3}>
                {t('dayClose.cashTotal')}
              </th>
              <td className="number">{birr(day.cash.expected)}</td>
              <td className="number">{birr(day.cash.counted)}</td>
              <td className="number">{birr(day.cash.variance)}</td>
            </tr>
          </tfoot>
        </table>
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
      <h2>{t('dayClose.customerPayments')}</h2>
      {payments.length === 0 && voided.count === 0 ? (
        <p className="muted">{t('dayClose.noCustomerPayments')}</p>
      ) : (
        <>
          <dl className="details">
            <div>
              <dt>{t('dayClose.paymentsReceived')}</dt>
              <dd>{t('dayClose.counted', { count: received.count, total: birr(received.total) })}</dd>
            </div>
            <div>
              <dt>{t('dayClose.paymentsVoided')}</dt>
              <dd>{t('dayClose.counted', { count: voided.count, total: birr(voided.total) })}</dd>
            </div>
          </dl>
          <table aria-label={t('dayClose.customerPayments')}>
            <thead>
              <tr>
                <th scope="col">{t('dayClose.document')}</th>
                <th scope="col">{t('dayClose.customer')}</th>
                <th scope="col">{t('dayClose.method')}</th>
                <th scope="col">{t('dayClose.reference')}</th>
                <th scope="col">{t('dayClose.payer')}</th>
                <th scope="col" className="number">
                  {t('dayClose.amount')}
                </th>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <td>
                    <code>{payment.number}</code>
                    {payment.status === 'voided' && ` · ${t('dayClose.voided')}`}
                  </td>
                  <td>
                    {payment.customer.name} <span className="muted">{payment.customer.code}</span>
                  </td>
                  <td>{name(payment.method)}</td>
                  <td>{payment.reference ? <code>{payment.reference}</code> : '—'}</td>
                  <td>{payment.payer ?? '—'}</td>
                  <td className="number">{birr(payment.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
