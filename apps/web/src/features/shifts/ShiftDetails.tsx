import { Money, type Shift } from '@pms/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';

/** Birr in the reader's language. */
export function useBirr() {
  const { i18n } = useTranslation();
  const language = i18n.language === 'am' ? 'am' : 'en';
  return (amount: string) => Money.of(amount).format(language);
}

/**
 * A shift's report: who, which drawer, the cash flows, and once closed the count against the expected cash. While
 * the shift is open the cashier sees no expected cash (the count is blind); a manager or auditor does.
 */
export function ShiftDetails({ shift }: { shift: Shift }) {
  const { t } = useTranslation();
  const birr = useBirr();
  const row = (label: string, value: ReactNode) => (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
  return (
    <>
      <dl className="details">
        {row(t('shifts.cashier'), shift.user.name)}
        {row(t('shifts.drawer'), shift.drawer.name)}
        {row(t('shifts.businessDate'), <DateText value={shift.businessDate} />)}
        {row(t('shifts.openedAt'), <DateText value={shift.openedAt} dateTime />)}
        {shift.closedAt && row(t('shifts.closedAt'), <DateText value={shift.closedAt} dateTime />)}
        {shift.closedBy && shift.closedBy.id !== shift.user.id && row(t('shifts.closedBy'), shift.closedBy.name)}
      </dl>
      <h2>{t('shifts.cash')}</h2>
      <table>
        <tbody>
          <tr>
            <th scope="row">{t('shifts.openingFloat')}</th>
            <td className="number">{birr(shift.openingFloat)}</td>
          </tr>
          {shift.cashSales !== null && (
            <tr>
              <th scope="row">{t('shifts.cashSales')}</th>
              <td className="number">{birr(shift.cashSales)}</td>
            </tr>
          )}
          {shift.cashRefunds !== null && (
            <tr>
              <th scope="row">{t('shifts.cashRefunds')}</th>
              <td className="number">{birr(shift.cashRefunds)}</td>
            </tr>
          )}
          <tr>
            <th scope="row">{t('shifts.payIns')}</th>
            <td className="number">{birr(shift.payIns)}</td>
          </tr>
          <tr>
            <th scope="row">{t('shifts.payOuts')}</th>
            <td className="number">{birr(shift.payOuts)}</td>
          </tr>
          {shift.cashExpenses !== null && (
            <tr>
              <th scope="row">{t('shifts.cashExpenses')}</th>
              <td className="number">{birr(shift.cashExpenses)}</td>
            </tr>
          )}
          {shift.cashReceived !== null && (
            <tr>
              <th scope="row">{t('shifts.cashReceived')}</th>
              <td className="number">{birr(shift.cashReceived)}</td>
            </tr>
          )}
          {shift.expectedCash !== null && (
            <tr>
              <th scope="row">{t('shifts.expectedCash')}</th>
              <td className="number">{birr(shift.expectedCash)}</td>
            </tr>
          )}
          {shift.countedCash !== null && (
            <tr>
              <th scope="row">{t('shifts.countedCash')}</th>
              <td className="number">{birr(shift.countedCash)}</td>
            </tr>
          )}
          {shift.variance !== null && (
            <tr>
              <th scope="row">{t('shifts.variance')}</th>
              <td className="number">
                <strong>{birr(shift.variance)}</strong>
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {shift.varianceNote && (
        <p>
          {t('shifts.varianceNote')}: {shift.varianceNote}
        </p>
      )}
      <h2>{t('shifts.movements')}</h2>
      {shift.movements.length === 0 ? (
        <p>{t('shifts.noMovements')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('shifts.time')}</th>
              <th scope="col">{t('shifts.kind')}</th>
              <th scope="col" className="number">
                {t('shifts.amount')}
              </th>
              <th scope="col">{t('shifts.reason')}</th>
              <th scope="col">{t('shifts.by')}</th>
            </tr>
          </thead>
          <tbody>
            {shift.movements.map((movement) => (
              <tr key={movement.id}>
                <td>
                  <DateText value={movement.createdAt} dateTime />
                </td>
                <td>{t(`shifts.kinds.${movement.kind}`)}</td>
                <td className="number">{birr(movement.amount)}</td>
                <td>{movement.reason}</td>
                <td>{movement.createdBy.name}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
