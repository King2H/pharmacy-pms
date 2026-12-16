import { ethiopianFiscalYear, toEthiopian, parseIsoDate, type TaxSummary, type TaxSummaryQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { useCalendar } from '../../components/useCalendar.js';
import { monthNames, today } from '../../lib/dates.js';
import { useBirr } from '../shifts/index.js';
import { useTaxSummary } from './queries.js';

/** This month in the user's calendar. */
function thisMonth(calendar: 'ethiopian' | 'gregorian'): TaxSummaryQuery {
  const { year, month } = calendar === 'ethiopian' ? toEthiopian(today()) : parseIsoDate(today());
  return { period: 'month', calendar, year, month };
}

/**
 * `/tax-summary` (#129, FR-FIN-5): VAT, turnover tax and sales totals of a month (by day) or an Ethiopian fiscal year
 * (by Ethiopian month, from Hamle 1), every branch. The sections shown follow the regimes in force in the period.
 * For the tax adviser's review, not a filed return.
 */
export function TaxSummaryPage() {
  const { t, i18n } = useTranslation();
  const calendar = useCalendar();
  const language = i18n.language === 'am' ? 'am' : 'en';
  const [query, setQuery] = useState<TaxSummaryQuery>(() => thisMonth(calendar));
  const summary = useTaxSummary(query);
  const months = monthNames(query.calendar, language);
  const fiscalYear = ethiopianFiscalYear(today()).year;
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('tax.summaryTitle')}</h1>
      <p role="note" className="notice">
        {t('tax.notAReturn')}
      </p>
      <div className="filters" role="search" aria-label={t('tax.period')}>
        <label>
          {t('tax.period')}
          <select
            value={query.period}
            onChange={(event) =>
              setQuery(
                event.target.value === 'fiscal_year'
                  ? { period: 'fiscal_year', calendar: 'ethiopian', year: fiscalYear }
                  : thisMonth(calendar),
              )
            }
          >
            <option value="month">{t('tax.periods.month')}</option>
            <option value="fiscal_year">{t('tax.periods.fiscal_year')}</option>
          </select>
        </label>
        {query.period === 'month' && (
          <>
            <label>
              {t('tax.calendar')}
              <select
                value={query.calendar}
                onChange={(event) => setQuery(thisMonth(event.target.value as 'ethiopian' | 'gregorian'))}
              >
                <option value="ethiopian">{t('tax.calendars.ethiopian')}</option>
                <option value="gregorian">{t('tax.calendars.gregorian')}</option>
              </select>
            </label>
            <label>
              {t('tax.month')}
              <select
                value={query.month}
                onChange={(event) => setQuery({ ...query, month: Number(event.target.value) })}
              >
                {months.map((name, i) => (
                  <option key={name} value={i + 1}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <label>
          {query.period === 'fiscal_year' ? t('tax.fiscalYear') : t('tax.year')}
          <input
            type="number"
            value={query.year}
            onChange={(event) => {
              const year = Number(event.target.value);
              if (Number.isInteger(year) && year >= 1900 && year <= 2200) setQuery({ ...query, year });
            }}
          />
        </label>
      </div>
      <QueryState query={summary}>
        {(data) => <Summary data={data} byMonth={query.period === 'fiscal_year'} />}
      </QueryState>
    </section>
  );
}

function Summary({ data, byMonth }: { data: TaxSummary; byMonth: boolean }) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const language = i18n.language === 'am' ? 'am' : 'en';
  const regimes = new Set(data.regimes.map((span) => span.regime));
  const vat = regimes.has('vat');
  const turnover = regimes.has('turnover_tax');
  const ethiopianMonths = monthNames('ethiopian', language);
  const rowLabel = (from: string) =>
    byMonth ? `${ethiopianMonths[toEthiopian(from).month - 1]} ${toEthiopian(from).year}` : <DateText value={from} />;
  return (
    <>
      <p>
        <DateText value={data.from} /> – <DateText value={data.to} />
      </p>
      <ul aria-label={t('tax.regimesInPeriod')}>
        {data.regimes.map((span) => (
          <li key={span.from}>
            {t(`tax.regimes.${span.regime}`)}: <DateText value={span.from} /> – <DateText value={span.to} />
          </li>
        ))}
      </ul>
      <div className="table-scroll">
        <table>
          <caption>{byMonth ? t('tax.byMonth') : t('tax.byDay')}</caption>
          <thead>
            <tr>
              <th scope="col">{byMonth ? t('tax.month') : t('tax.day')}</th>
              <th scope="col" className="number">
                {t('tax.sales')}
              </th>
              <th scope="col" className="number">
                {t('tax.returns')}
              </th>
              <th scope="col" className="number">
                {t('tax.netSales')}
              </th>
              {vat && (
                <>
                  <th scope="col" className="number">
                    {t('tax.outputVat')}
                  </th>
                  <th scope="col" className="number">
                    {t('tax.inputVat')}
                  </th>
                  <th scope="col" className="number">
                    {t('tax.vatDifference')}
                  </th>
                </>
              )}
              {turnover && (
                <th scope="col" className="number">
                  {t('tax.turnoverTax')}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.from}>
                <th scope="row">{rowLabel(row.from)}</th>
                <td className="number">{birr(row.sales)}</td>
                <td className="number">{birr(row.returns)}</td>
                <td className="number">{birr(row.netSales)}</td>
                {vat && (
                  <>
                    <td className="number">{birr(row.outputVat)}</td>
                    <td className="number">{birr(row.inputVat)}</td>
                    <td className="number">{birr(row.vatDifference)}</td>
                  </>
                )}
                {turnover && <td className="number">{birr(row.turnoverTax)}</td>}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{t('tax.total')}</th>
              <td className="number">{birr(data.totals.sales)}</td>
              <td className="number">{birr(data.totals.returns)}</td>
              <td className="number">
                <strong>{birr(data.totals.netSales)}</strong>
              </td>
              {vat && (
                <>
                  <td className="number">{birr(data.totals.outputVat)}</td>
                  <td className="number">{birr(data.totals.inputVat)}</td>
                  <td className="number">
                    <strong>{birr(data.totals.vatDifference)}</strong>
                  </td>
                </>
              )}
              {turnover && (
                <td className="number">
                  <strong>{birr(data.totals.turnoverTax)}</strong>
                </td>
              )}
            </tr>
          </tfoot>
        </table>
      </div>
      {vat && (
        <section aria-labelledby="vat-title">
          <h2 id="vat-title">{t('tax.vatSection')}</h2>
          <table>
            <caption>{t('tax.outputByRate')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('products.taxCategory')}</th>
                <th scope="col" className="number">
                  {t('tax.ratePercent')}
                </th>
                <th scope="col" className="number">
                  {t('tax.sales')}
                </th>
                <th scope="col" className="number">
                  {t('tax.vatOnSales')}
                </th>
                <th scope="col" className="number">
                  {t('tax.returns')}
                </th>
                <th scope="col" className="number">
                  {t('tax.vatOnReturns')}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.outputVatByRate.map((line) => (
                <tr key={`${line.category}-${line.ratePercent}`}>
                  <th scope="row">{t(`products.taxCategories.${line.category}`)}</th>
                  <td className="number">{line.ratePercent} %</td>
                  <td className="number">{birr(line.sales)}</td>
                  <td className="number">{birr(line.vat)}</td>
                  <td className="number">{birr(line.returns)}</td>
                  <td className="number">{birr(line.returnsVat)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="details" aria-label={t('tax.inputVat')}>
            <div>
              <dt>{t('tax.input.supplierInvoices')}</dt>
              <dd>{birr(data.inputVat.supplierInvoices)}</dd>
            </div>
            <div>
              <dt>{t('tax.input.creditNotes')}</dt>
              <dd>−{birr(data.inputVat.creditNotes)}</dd>
            </div>
            <div>
              <dt>{t('tax.input.expenses')}</dt>
              <dd>{birr(data.inputVat.expenses)}</dd>
            </div>
            <div>
              <dt>{t('tax.inputVat')}</dt>
              <dd>
                <strong>{birr(data.inputVat.total)}</strong>
              </dd>
            </div>
          </dl>
        </section>
      )}
      {regimes.has('presumptive') && <p className="muted">{t('tax.presumptiveNote')}</p>}
    </>
  );
}
