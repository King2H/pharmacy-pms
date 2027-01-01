import { Money, type Shift } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { DetailList, Table, Td, Th } from '../../components/ui/index.js';
import { sectionHeading } from '../../components/ui/styles.js';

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
  return (
    <>
      <DetailList
        items={[
          { label: t('shifts.cashier'), value: shift.user.name },
          { label: t('shifts.drawer'), value: shift.drawer.name },
          { label: t('shifts.businessDate'), value: <DateText value={shift.businessDate} /> },
          { label: t('shifts.openedAt'), value: <DateText value={shift.openedAt} dateTime /> },
          shift.closedAt ? { label: t('shifts.closedAt'), value: <DateText value={shift.closedAt} dateTime /> } : null,
          shift.closedBy && shift.closedBy.id !== shift.user.id
            ? { label: t('shifts.closedBy'), value: shift.closedBy.name }
            : null,
        ]}
      />
      <h2 className={sectionHeading}>{t('shifts.cash')}</h2>
      <Table label={t('shifts.cash')}>
        <tbody>
          <tr>
            <Th scope="row">{t('shifts.openingFloat')}</Th>
            <Td numeric>{birr(shift.openingFloat)}</Td>
          </tr>
          {shift.cashSales !== null && (
            <tr>
              <Th scope="row">{t('shifts.cashSales')}</Th>
              <Td numeric>{birr(shift.cashSales)}</Td>
            </tr>
          )}
          {shift.cashRefunds !== null && (
            <tr>
              <Th scope="row">{t('shifts.cashRefunds')}</Th>
              <Td numeric>{birr(shift.cashRefunds)}</Td>
            </tr>
          )}
          <tr>
            <Th scope="row">{t('shifts.payIns')}</Th>
            <Td numeric>{birr(shift.payIns)}</Td>
          </tr>
          <tr>
            <Th scope="row">{t('shifts.payOuts')}</Th>
            <Td numeric>{birr(shift.payOuts)}</Td>
          </tr>
          {shift.cashExpenses !== null && (
            <tr>
              <Th scope="row">{t('shifts.cashExpenses')}</Th>
              <Td numeric>{birr(shift.cashExpenses)}</Td>
            </tr>
          )}
          {shift.cashReceived !== null && (
            <tr>
              <Th scope="row">{t('shifts.cashReceived')}</Th>
              <Td numeric>{birr(shift.cashReceived)}</Td>
            </tr>
          )}
          {shift.expectedCash !== null && (
            <tr>
              <Th scope="row">{t('shifts.expectedCash')}</Th>
              <Td numeric>{birr(shift.expectedCash)}</Td>
            </tr>
          )}
          {shift.countedCash !== null && (
            <tr>
              <Th scope="row">{t('shifts.countedCash')}</Th>
              <Td numeric>{birr(shift.countedCash)}</Td>
            </tr>
          )}
          {shift.variance !== null && (
            <tr>
              <Th scope="row">{t('shifts.variance')}</Th>
              <Td numeric>
                <strong>{birr(shift.variance)}</strong>
              </Td>
            </tr>
          )}
        </tbody>
      </Table>
      {shift.varianceNote && (
        <p className="mt-0 mb-6 text-body text-text">
          {t('shifts.varianceNote')}: {shift.varianceNote}
        </p>
      )}
      <h2 className={sectionHeading}>{t('shifts.movements')}</h2>
      {shift.movements.length === 0 ? (
        <p className="mt-0 mb-6 text-body text-text-muted">{t('shifts.noMovements')}</p>
      ) : (
        <Table label={t('shifts.movements')}>
          <thead>
            <tr>
              <Th>{t('shifts.time')}</Th>
              <Th>{t('shifts.kind')}</Th>
              <Th numeric>{t('shifts.amount')}</Th>
              <Th>{t('shifts.reason')}</Th>
              <Th>{t('shifts.by')}</Th>
            </tr>
          </thead>
          <tbody>
            {shift.movements.map((movement) => (
              <tr key={movement.id}>
                <Td>
                  <DateText value={movement.createdAt} dateTime />
                </Td>
                <Td>{t(`shifts.kinds.${movement.kind}`)}</Td>
                <Td numeric>{birr(movement.amount)}</Td>
                <Td>{movement.reason}</Td>
                <Td>{movement.createdBy.name}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  );
}
