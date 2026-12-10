import { Money, type PriceReviewItem } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import type { Language } from '../../i18n/index.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { useKeepPrices, usePriceReviews } from './queries.js';

/**
 * Prices to review after a cost change (#55, Phase 1 §5.1): products whose latest cost arrived after their prices
 * were last set or kept, and no longer fits them. Set a new price on the product page, or keep the prices here.
 */
export function PriceReviewPage() {
  const { t } = useTranslation();
  const reviews = usePriceReviews();
  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('priceReview.title')}</h1>
      </div>
      <QueryState query={reviews}>
        {({ thresholdPercent, items }) => (
          <>
            <p className="field-hint">{t('priceReview.intro', { percent: thresholdPercent })}</p>
            {items.length === 0 ? (
              <p className="muted">{t('priceReview.none')}</p>
            ) : (
              items.map((item) => <ReviewItem key={item.productId} item={item} />)
            )}
          </>
        )}
      </QueryState>
    </section>
  );
}

function ReviewItem({ item }: { item: PriceReviewItem }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language as Language;
  const keep = useKeepPrices();
  const money = (amount: string, decimals = 2) => Money.of(amount).format(language, decimals);
  const headingId = `review-${item.productId}`;
  const error = keep.error;
  return (
    <article className="review" aria-labelledby={headingId}>
      <h2 id={headingId}>
        <Link to={`/products/${item.productId}#prices-title`}>{item.brandName}</Link>{' '}
        <span className="muted">{item.internalCode}</span>
      </h2>
      <p>
        {t('priceReview.cost', {
          cost: money(item.baseUnitCost, 4),
          previous: item.previousBaseUnitCost ? money(item.previousBaseUnitCost, 4) : t('common.none'),
          change: item.changePercent === null ? t('common.none') : `${item.changePercent} %`,
        })}{' '}
        · <DateText value={item.costReceivedAt} dateTime />
      </p>
      <ul className="tags" aria-label={t('priceReview.reasons')}>
        {item.reasons.map((reason) => (
          <li key={reason}>{t(`priceReview.reasonLabels.${reason}`)}</li>
        ))}
      </ul>
      <table>
        <thead>
          <tr>
            <th scope="col">{t('units.unit')}</th>
            <th scope="col">{t('priceReview.unitCost')}</th>
            <th scope="col">{t('prices.current')}</th>
            <th scope="col">{t('priceReview.markup')}</th>
            <th scope="col">{t('priceReview.maxPrice')}</th>
          </tr>
        </thead>
        <tbody>
          {item.units.map((unit) => (
            <tr key={unit.unitId}>
              <th scope="row">{language === 'am' && unit.nameAm ? unit.nameAm : unit.nameEn}</th>
              <td>{money(unit.cost)}</td>
              <td>{unit.price ? money(unit.price) : <span className="muted">{t('prices.notSet')}</span>}</td>
              <td>
                {unit.markupPercent === null ? t('common.none') : `${unit.markupPercent} %`}
                {unit.belowCost && <p className="field-error">{t('priceReview.reasonLabels.below_cost')}</p>}
                {unit.aboveCap && <p className="field-error">{t('priceReview.reasonLabels.above_cap')}</p>}
              </td>
              <td>{unit.maxPrice ? money(unit.maxPrice) : t('common.none')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="actions">
        <Link className="button primary" to={`/products/${item.productId}#prices-title`}>
          {t('priceReview.setPrices')}
        </Link>{' '}
        <button
          type="button"
          disabled={keep.isPending}
          onClick={() => keep.mutate({ productId: item.productId, body: { baseUnitCost: item.baseUnitCost } })}
        >
          {t('priceReview.keep')}
        </button>
      </p>
      {error && (
        <p role="alert" className="form-error">
          {error instanceof ApiError && error.code === 'COST_CHANGED'
            ? t('priceReview.costChanged')
            : errorMessage(t, error)}
        </p>
      )}
    </article>
  );
}
