import { formatExpiry, Money, type StockAdjustment } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { localName, unitName } from '../catalogue/index.js';
import { useStockAdjustment } from './queries.js';

/** One posted stock adjustment (#65): what moved, why, who did it and who approved it. */
export function StockAdjustmentPage() {
  const { id = '' } = useParams();
  const adjustment = useStockAdjustment(id);
  return <QueryState query={adjustment}>{(a) => <AdjustmentView adjustment={a} />}</QueryState>;
}

function AdjustmentView({ adjustment }: { adjustment: StockAdjustment }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'am' ? 'am' : 'en';
  const money = (value: string | null) => (value === null ? '—' : Money.of(value).format(language));
  const none = t('common.none');
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/stock-adjustments">{t('adjustments.backToList')}</Link>
      </p>
      <h1 id="page-title">{t('adjustments.adjustmentTitle', { number: adjustment.number })}</h1>
      <dl className="details">
        <div>
          <dt>{t('adjustments.reason')}</dt>
          <dd>{t(`adjustments.reasons.${adjustment.reason}`)}</dd>
        </div>
        <div>
          <dt>{t('adjustments.note')}</dt>
          <dd>{adjustment.note}</dd>
        </div>
        <div>
          <dt>{t('adjustments.date')}</dt>
          <dd>
            <DateText value={adjustment.businessDate} />
          </dd>
        </div>
        <div>
          <dt>{t('adjustments.createdBy')}</dt>
          <dd>{adjustment.createdBy ?? none}</dd>
        </div>
        <div>
          <dt>{t('adjustments.approvedBy')}</dt>
          <dd>
            {adjustment.approvedBy
              ? t('adjustments.approvedWith', { name: adjustment.approvedBy, reason: adjustment.approvalReason })
              : t('adjustments.withinLimit')}
          </dd>
        </div>
        {adjustment.value !== null && (
          <div>
            <dt>{t('adjustments.value')}</dt>
            <dd>{money(adjustment.value)}</dd>
          </div>
        )}
      </dl>
      <h2 id="lines-title">{t('adjustments.linesTitle')}</h2>
      <table aria-labelledby="lines-title">
        <thead>
          <tr>
            <th scope="col">{t('adjustments.product')}</th>
            <th scope="col">{t('adjustments.lot')}</th>
            <th scope="col">{t('adjustments.location')}</th>
            <th scope="col">{t('adjustments.quantity')}</th>
            <th scope="col">{t('adjustments.baseUnits')}</th>
            {adjustment.value !== null && <th scope="col">{t('adjustments.value')}</th>}
          </tr>
        </thead>
        <tbody>
          {adjustment.lines.map((line) => (
            <tr key={line.lineNo}>
              <td>
                {line.product.brandName} ({line.product.internalCode})
              </td>
              <td>
                {line.lot.batchNo} · {formatExpiry({ date: line.lot.expiryDate, precision: line.lot.expiryPrecision })}
                {line.lot.source === 'found' && ` · ${t('adjustments.newLot')}`}
              </td>
              <td>{localName(line.location, language)}</td>
              <td>
                {line.quantity > 0 ? `+${line.quantity}` : line.quantity} {unitName(line.unit, language)}
              </td>
              <td>{line.baseQuantity > 0 ? `+${line.baseQuantity}` : line.baseQuantity}</td>
              {adjustment.value !== null && <td>{money(line.value)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
