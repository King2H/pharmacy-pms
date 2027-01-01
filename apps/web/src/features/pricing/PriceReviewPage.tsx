import { Money, type PriceReviewItem } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import {
  Badge,
  Button,
  ButtonLink,
  EmptyState,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { fieldError, fieldHint, formAlert, textLink } from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('priceReview.title')}</span>} />
        <QueryState query={reviews}>
          {({ thresholdPercent, items }) => (
            <>
              <p className={`${fieldHint} mb-4`}>{t('priceReview.intro', { percent: thresholdPercent })}</p>
              {items.length === 0 ? (
                <EmptyState message={t('priceReview.none')} />
              ) : (
                items.map((item) => <ReviewItem key={item.productId} item={item} />)
              )}
            </>
          )}
        </QueryState>
      </section>
    </PageContainer>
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
    <article
      className="mb-6 rounded-lg border border-border bg-surface p-4 shadow-card sm:p-6"
      aria-labelledby={headingId}
    >
      <h2 id={headingId} className="mt-0 mb-2 text-section font-semibold text-text">
        <Link to={`/products/${item.productId}#prices-title`} className={textLink}>
          {item.brandName}
        </Link>{' '}
        <span className="text-body font-normal text-text-muted">{item.internalCode}</span>
      </h2>
      <p className="mt-0 mb-3 text-body text-text">
        {t('priceReview.cost', {
          cost: money(item.baseUnitCost, 4),
          previous: item.previousBaseUnitCost ? money(item.previousBaseUnitCost, 4) : t('common.none'),
          change: item.changePercent === null ? t('common.none') : `${item.changePercent} %`,
        })}{' '}
        · <DateText value={item.costReceivedAt} dateTime />
      </p>
      <ul className="mt-0 mb-4 flex list-none flex-wrap gap-2 p-0" aria-label={t('priceReview.reasons')}>
        {item.reasons.map((reason) => (
          <li key={reason}>
            <Badge tone="danger">{t(`priceReview.reasonLabels.${reason}`)}</Badge>
          </li>
        ))}
      </ul>
      <Table>
        <thead>
          <tr>
            <Th>{t('units.unit')}</Th>
            <Th numeric>{t('priceReview.unitCost')}</Th>
            <Th numeric>{t('prices.current')}</Th>
            <Th numeric>{t('priceReview.markup')}</Th>
            <Th numeric>{t('priceReview.maxPrice')}</Th>
          </tr>
        </thead>
        <tbody>
          {item.units.map((unit) => (
            <tr key={unit.unitId}>
              <Th scope="row">{language === 'am' && unit.nameAm ? unit.nameAm : unit.nameEn}</Th>
              <Td numeric>{money(unit.cost)}</Td>
              <Td numeric>
                {unit.price ? money(unit.price) : <span className="text-text-muted">{t('prices.notSet')}</span>}
              </Td>
              <Td numeric>
                {unit.markupPercent === null ? t('common.none') : `${unit.markupPercent} %`}
                {unit.belowCost && (
                  <p className={`${fieldError} whitespace-normal`}>{t('priceReview.reasonLabels.below_cost')}</p>
                )}
                {unit.aboveCap && (
                  <p className={`${fieldError} whitespace-normal`}>{t('priceReview.reasonLabels.above_cap')}</p>
                )}
              </Td>
              <Td numeric>{unit.maxPrice ? money(unit.maxPrice) : t('common.none')}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div className="flex flex-wrap items-center gap-2">
        <ButtonLink variant="primary" to={`/products/${item.productId}#prices-title`}>
          {t('priceReview.setPrices')}
        </ButtonLink>
        <Button
          disabled={keep.isPending}
          onClick={() => keep.mutate({ productId: item.productId, body: { baseUnitCost: item.baseUnitCost } })}
        >
          {t('priceReview.keep')}
        </Button>
      </div>
      {error && (
        <p role="alert" className={`${formAlert} mt-4 mb-0`}>
          {error instanceof ApiError && error.code === 'COST_CHANGED'
            ? t('priceReview.costChanged')
            : errorMessage(t, error)}
        </p>
      )}
    </article>
  );
}
