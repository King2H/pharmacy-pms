import { Money } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { DetailList, EmptyState, Table, Td, Th } from '../../components/ui/index.js';
import { sectionHeading, textLink } from '../../components/ui/styles.js';
import { birr } from './labels.js';
import { useProductPurchaseCosts } from './queries.js';

/** A change in percent, signed: "+11.11 %" or "−5.00 %". */
export function ChangeText({ percent }: { percent: string | null }) {
  const { t } = useTranslation();
  if (percent === null) return <span className="text-text-muted">{t('common.none')}</span>;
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
      <h2 id="purchases-title" className={sectionHeading}>
        {t('purchaseHistory.costsTitle')}
      </h2>
      <QueryState query={costs}>
        {({ lastCost, lowest, highest, trend }) =>
          lastCost === null ? (
            <EmptyState message={t('purchaseHistory.noCost')} />
          ) : (
            <>
              <DetailList
                label={t('purchaseHistory.costsSummary')}
                items={[
                  {
                    label: t('purchaseHistory.lastCost', { unit: baseUnit ?? '' }),
                    value: (
                      <>
                        {cost(lastCost.baseUnitCost)} <ChangeText percent={lastCost.changePercent} />
                      </>
                    ),
                  },
                  {
                    label: t('purchaseHistory.lastBought'),
                    value: (
                      <>
                        <DateText value={lastCost.postedDate} /> · {lastCost.supplier.name}
                      </>
                    ),
                  },
                  {
                    label: t('purchaseHistory.range', { count: trend.length }),
                    value: `${cost(lowest as string)} – ${cost(highest as string)}`,
                  },
                ]}
              />
              <Table caption={t('purchaseHistory.trend')}>
                <thead>
                  <tr>
                    <Th>{t('purchaseHistory.date')}</Th>
                    <Th>{t('purchaseHistory.receipt')}</Th>
                    <Th>{t('purchaseHistory.supplier')}</Th>
                    <Th numeric>{t('purchaseHistory.baseUnitCost')}</Th>
                    <Th numeric>{t('purchaseHistory.change')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {trend.map((point) => (
                    <tr key={point.receiptId + point.baseUnitCost}>
                      <Td>
                        <DateText value={point.postedDate} />
                      </Td>
                      <Td>
                        <Link to={`/goods-receipts/${point.receiptId}`} className={textLink}>
                          {point.receiptNumber}
                        </Link>
                      </Td>
                      <Td>{point.supplier.name}</Td>
                      <Td numeric>{cost(point.baseUnitCost)}</Td>
                      <Td numeric>
                        <ChangeText percent={point.changePercent} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </>
          )
        }
      </QueryState>
      <p className="mt-0 mb-6 text-body">
        <Link to={`/purchase-history?product=${productId}`} className={textLink}>
          {t('purchaseHistory.allPurchases')}
        </Link>
      </p>
    </section>
  );
}
