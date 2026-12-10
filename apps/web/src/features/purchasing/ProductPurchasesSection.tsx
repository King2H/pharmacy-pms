import { Money } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { birr } from './labels.js';
import { useProductPurchaseCosts } from './queries.js';

/** A change in percent, signed: "+11.11 %" or "−5.00 %". */
export function ChangeText({ percent }: { percent: string | null }) {
  const { t } = useTranslation();
  if (percent === null) return <span className="muted">{t('common.none')}</span>;
  const value = Money.of(percent);
  const sign = value.isPositive() ? '+' : value.isNegative() ? '−' : '';
  return (
    <span>
      {sign}
      {value.abs().toFixed(2)} %
    </span>
  );
}

/**
 * The product's last cost at the branch and how it moved over the last receipts (#55, FR-PUR-6), on the product
 * page for those who see costs. Costs are per base unit, so packs of any size compare.
 */
export function ProductPurchasesSection({ productId, baseUnit }: { productId: string; baseUnit: string | null }) {
  const { t, i18n } = useTranslation();
  const costs = useProductPurchaseCosts(productId);
  const cost = (amount: string) => birr(amount, i18n.language, 4);
  return (
    <section aria-labelledby="purchases-title">
      <h2 id="purchases-title">{t('purchaseHistory.costsTitle')}</h2>
      <QueryState query={costs}>
        {({ lastCost, lowest, highest, trend }) =>
          lastCost === null ? (
            <p className="muted">{t('purchaseHistory.noCost')}</p>
          ) : (
            <>
              <dl className="details" aria-label={t('purchaseHistory.costsSummary')}>
                <div>
                  <dt>{t('purchaseHistory.lastCost', { unit: baseUnit ?? '' })}</dt>
                  <dd>
                    {cost(lastCost.baseUnitCost)} <ChangeText percent={lastCost.changePercent} />
                  </dd>
                </div>
                <div>
                  <dt>{t('purchaseHistory.lastBought')}</dt>
                  <dd>
                    <DateText value={lastCost.postedDate} /> · {lastCost.supplier.name}
                  </dd>
                </div>
                <div>
                  <dt>{t('purchaseHistory.range', { count: trend.length })}</dt>
                  <dd>
                    {cost(lowest as string)} – {cost(highest as string)}
                  </dd>
                </div>
              </dl>
              <table>
                <caption>{t('purchaseHistory.trend')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('purchaseHistory.date')}</th>
                    <th scope="col">{t('purchaseHistory.receipt')}</th>
                    <th scope="col">{t('purchaseHistory.supplier')}</th>
                    <th scope="col">{t('purchaseHistory.baseUnitCost')}</th>
                    <th scope="col">{t('purchaseHistory.change')}</th>
                  </tr>
                </thead>
                <tbody>
                  {trend.map((point) => (
                    <tr key={point.receiptId + point.baseUnitCost}>
                      <td>
                        <DateText value={point.postedDate} />
                      </td>
                      <td>
                        <Link to={`/goods-receipts/${point.receiptId}`}>{point.receiptNumber}</Link>
                      </td>
                      <td>{point.supplier.name}</td>
                      <td>{cost(point.baseUnitCost)}</td>
                      <td>
                        <ChangeText percent={point.changePercent} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )
        }
      </QueryState>
      <p>
        <Link to={`/purchase-history?product=${productId}`}>{t('purchaseHistory.allPurchases')}</Link>
      </p>
    </section>
  );
}
