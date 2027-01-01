import { Money } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { ButtonLink, FilterBar, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import { monthName } from './expiryText.js';
import { useExpiryCalendar } from './queries.js';

const SPANS = [6, 12, 24] as const;

/**
 * The expiry calendar (#67, FR-BAT-4): stock outside Quarantine by the month it expires, from this month on, so
 * returns, transfers and promotions can be planned ahead. A month opens the stock that expires in it.
 */
export function ExpiryCalendarPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'am' ? 'am' : 'en';
  const [months, setMonths] = useState<number>(12);
  const calendar = useExpiryCalendar(months);
  const money = (value: string | null) => (value === null ? '—' : Money.of(value).format(language));
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('expiry.calendarTitle')}</span>}
          description={t('expiry.calendarExplain')}
          actions={<ButtonLink to="/expiry">{t('expiry.title')}</ButtonLink>}
        />
        <FilterBar>
          <SelectField
            label={t('expiry.span')}
            value={months}
            onChange={(event) => setMonths(Number(event.target.value))}
          >
            {SPANS.map((span) => (
              <option key={span} value={span}>
                {t('expiry.months', { count: span })}
              </option>
            ))}
          </SelectField>
        </FilterBar>
        <QueryState query={calendar}>
          {(data) => {
            const withCost = data.later.value !== null;
            const most = Math.max(1, ...data.months.map((month) => month.quantity));
            return (
              <Table label={t('expiry.calendarTitle')}>
                <thead>
                  <tr>
                    <Th>{t('expiry.month')}</Th>
                    <Th numeric>{t('expiry.lotsHeader')}</Th>
                    <Th numeric>{t('expiry.quantity')}</Th>
                    {withCost && <Th numeric>{t('expiry.worth')}</Th>}
                    <Th aria-hidden="true" />
                  </tr>
                </thead>
                <tbody>
                  {data.months.map((month) => (
                    <tr key={month.month}>
                      <Th scope="row">
                        {month.lots > 0 ? (
                          <Link to={`/expiry?month=${month.month}`} className={textLink}>
                            {monthName(month.month, language)}
                          </Link>
                        ) : (
                          monthName(month.month, language)
                        )}
                      </Th>
                      <Td numeric>{month.lots}</Td>
                      <Td numeric>{month.quantity}</Td>
                      {withCost && <Td numeric>{money(month.value)}</Td>}
                      <Td aria-hidden="true">
                        {/* The bar is the month's share of the busiest month: a glance, not a figure to read. */}
                        <div className="w-48 max-w-full">
                          <span
                            className="block h-2.5 rounded-sm bg-primary"
                            style={{ width: `${(month.quantity / most) * 100}%` }}
                          />
                        </div>
                      </Td>
                    </tr>
                  ))}
                  <tr>
                    <Th scope="row">{t('expiry.later')}</Th>
                    <Td numeric>{data.later.lots}</Td>
                    <Td numeric>{data.later.quantity}</Td>
                    {withCost && <Td numeric>{money(data.later.value)}</Td>}
                    <Td aria-hidden="true" />
                  </tr>
                </tbody>
              </Table>
            );
          }}
        </QueryState>
      </section>
    </PageContainer>
  );
}
