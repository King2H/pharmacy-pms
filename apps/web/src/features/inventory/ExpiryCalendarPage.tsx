import { Money } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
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
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('expiry.calendarTitle')}</h1>
        <Link className="button" to="/expiry">
          {t('expiry.title')}
        </Link>
      </div>
      <p className="muted">{t('expiry.calendarExplain')}</p>
      <div className="filters">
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
      </div>
      <QueryState query={calendar}>
        {(data) => {
          const withCost = data.later.value !== null;
          const most = Math.max(1, ...data.months.map((month) => month.quantity));
          return (
            <table className="expiry-calendar">
              <thead>
                <tr>
                  <th scope="col">{t('expiry.month')}</th>
                  <th scope="col" className="number">
                    {t('expiry.lotsHeader')}
                  </th>
                  <th scope="col" className="number">
                    {t('expiry.quantity')}
                  </th>
                  {withCost && (
                    <th scope="col" className="number">
                      {t('expiry.worth')}
                    </th>
                  )}
                  <th scope="col" aria-hidden="true" />
                </tr>
              </thead>
              <tbody>
                {data.months.map((month) => (
                  <tr key={month.month}>
                    <th scope="row">
                      {month.lots > 0 ? (
                        <Link to={`/expiry?month=${month.month}`}>{monthName(month.month, language)}</Link>
                      ) : (
                        monthName(month.month, language)
                      )}
                    </th>
                    <td className="number">{month.lots}</td>
                    <td className="number">{month.quantity}</td>
                    {withCost && <td className="number">{money(month.value)}</td>}
                    <td className="bar-cell" aria-hidden="true">
                      <span className="bar" style={{ width: `${(month.quantity / most) * 100}%` }} />
                    </td>
                  </tr>
                ))}
                <tr>
                  <th scope="row">{t('expiry.later')}</th>
                  <td className="number">{data.later.lots}</td>
                  <td className="number">{data.later.quantity}</td>
                  {withCost && <td className="number">{money(data.later.value)}</td>}
                  <td aria-hidden="true" />
                </tr>
              </tbody>
            </table>
          );
        }}
      </QueryState>
    </section>
  );
}
