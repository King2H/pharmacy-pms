import {
  Money,
  markupPercent,
  pricePerBaseUnit,
  type PriceEntry,
  type ProductUnit,
  type SetPriceResponse,
} from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { Button, EmptyState, Input, Table, Td, Th } from '../../components/ui/index.js';
import { fieldError, fieldHint, focusRing, formAlert, linkButton, sectionHeading } from '../../components/ui/styles.js';
import type { Language } from '../../i18n/index.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { unitName, useUnits } from '../catalogue/index.js';
import { usePriceChanges, usePrices, useProductCost } from './queries.js';

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

/**
 * Selling prices of a product's sellable units (#40, FR-PRD-5): what is charged now, what is scheduled, and the
 * history. Shown to everyone; changed with prices.change. Those who may see costs also see the latest cost and the
 * markup of each current price over it (#55).
 */
export function PricesSection({
  productId,
  canChange,
  canSeeCost = false,
}: {
  productId: string;
  canChange: boolean;
  canSeeCost?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language as Language;
  const units = useUnits(productId);
  const prices = usePrices(productId);
  const { cancel } = usePriceChanges(productId);
  const latest = useProductCost(productId, canSeeCost).data;
  const baseCost = latest?.baseUnitCost ? Money.of(latest.baseUnitCost) : null;
  const money = (amount: string) => Money.of(amount).format(language);
  return (
    <section aria-labelledby="prices-title">
      <h2 id="prices-title" className={sectionHeading}>
        {t('prices.title')}
      </h2>
      <QueryState query={prices}>
        {({ prices: list, markupCapPercent }) => (
          <QueryState query={units}>
            {(allUnits) => {
              const sellable = allUnits.filter((unit) => unit.isSellable && unit.isActive);
              const base = allUnits.find((unit) => unit.factor === 1);
              const currentOf = (unitId: string) => list.find((p) => p.unitId === unitId && p.status === 'current');
              const basePrice = base && currentOf(base.id);
              return (
                <>
                  {markupCapPercent !== null && (
                    <p className={`${fieldHint} mb-2`}>{t('prices.capNote', { percent: markupCapPercent })}</p>
                  )}
                  {baseCost && (
                    <p className={`${fieldHint} mb-2`}>
                      {t('prices.costNote', {
                        cost: baseCost.format(language, 4),
                        unit: base ? unitName(base, language) : '',
                      })}
                    </p>
                  )}
                  {sellable.length === 0 ? (
                    <EmptyState message={t('prices.noSellableUnit')} />
                  ) : (
                    <Table>
                      <thead>
                        <tr>
                          <Th>{t('units.unit')}</Th>
                          <Th numeric>{t('prices.current')}</Th>
                          <Th numeric>{t('prices.perBaseUnit', { base: base ? unitName(base, language) : '' })}</Th>
                          {baseCost && <Th numeric>{t('prices.markup')}</Th>}
                          <Th>{t('prices.scheduled')}</Th>
                          {canChange && <Th>{t('prices.change')}</Th>}
                        </tr>
                      </thead>
                      <tbody>
                        {sellable.map((unit) => {
                          const current = currentOf(unit.id);
                          const perBase =
                            current && unit.factor > 1 ? pricePerBaseUnit(Money.of(current.price), unit.factor) : null;
                          // A pack dearer per base unit than the single unit is usually a mistake.
                          const dearer =
                            perBase !== null &&
                            basePrice !== undefined &&
                            perBase.greaterThan(Money.of(basePrice.price));
                          const scheduled = list.filter((p) => p.unitId === unit.id && p.status === 'scheduled');
                          const unitCost = baseCost?.times(unit.factor);
                          const markup = current && unitCost ? markupPercent(Money.of(current.price), unitCost) : null;
                          return (
                            <tr key={unit.id}>
                              <Th scope="row">{unitName(unit, language)}</Th>
                              <Td numeric>
                                {current ? (
                                  money(current.price)
                                ) : (
                                  <span className="text-text-muted">{t('prices.notSet')}</span>
                                )}
                              </Td>
                              <Td numeric>
                                {perBase
                                  ? perBase.format(language, perBase.round().equals(perBase) ? 2 : 4)
                                  : t('common.none')}
                                {dearer && (
                                  <p className={`${fieldError} whitespace-normal`}>{t('prices.packDearer')}</p>
                                )}
                              </Td>
                              {baseCost && (
                                <Td numeric>
                                  {markup === null ? t('common.none') : `${markup} %`}
                                  {markup !== null && markup.startsWith('-') && (
                                    <p className={`${fieldError} whitespace-normal`}>{t('prices.belowCost')}</p>
                                  )}
                                </Td>
                              )}
                              <Td>
                                <ul className="m-0 flex list-none flex-col gap-1 p-0">
                                  {scheduled.map((price) => (
                                    <li key={price.id} className="flex flex-wrap items-center gap-x-2">
                                      {money(price.price)} · <DateText value={price.effectiveFrom} dateTime />
                                      {canChange && (
                                        <button
                                          type="button"
                                          className={linkButton}
                                          aria-label={t('prices.cancelFor', { unit: unitName(unit, language) })}
                                          onClick={() => cancel.mutate(price.id)}
                                        >
                                          {t('prices.cancel')}
                                        </button>
                                      )}
                                    </li>
                                  ))}
                                </ul>
                              </Td>
                              {canChange && (
                                <Td>
                                  <PriceForm productId={productId} unit={unit} />
                                </Td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </Table>
                  )}
                  {cancel.error && (
                    <p role="alert" className={formAlert}>
                      {errorMessage(t, cancel.error)}
                    </p>
                  )}
                  {list.length > 0 && <PriceHistory prices={list} units={allUnits} />}
                </>
              );
            }}
          </QueryState>
        )}
      </QueryState>
    </section>
  );
}

function PriceForm({ productId, unit }: { productId: string; unit: ProductUnit }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language as Language;
  const { set } = usePriceChanges(productId);
  const [price, setPrice] = useState('');
  const [start, setStart] = useState<string | null>(null);
  const [problem, setProblem] = useState<string>();
  const [markup, setMarkup] = useState<SetPriceResponse['markup']>();
  const name = unitName(unit, language);
  const error = set.error;
  const serverProblem =
    error instanceof ApiError && error.code === 'MARKUP_ABOVE_CAP'
      ? t('prices.aboveCapBlocked', { max: Money.of(String(error.details.maxPrice)).format(language) })
      : error instanceof ApiError && error.code === 'ALREADY_EXISTS'
        ? t('prices.sameStart')
        : (fieldIssue(error, 'effectiveFrom')?.message ??
          fieldIssue(error, 'price')?.message ??
          (error ? errorMessage(t, error) : undefined));
  return (
    <form
      className="m-0 flex flex-wrap items-start gap-2"
      aria-label={t('prices.changeFor', { unit: name })}
      onSubmit={(event) => {
        event.preventDefault();
        const amount = price.trim();
        const valid = AMOUNT.test(amount) && Money.of(amount).isPositive();
        setProblem(valid ? undefined : t('prices.amountHint'));
        if (!valid) return;
        set.mutate(
          { unitId: unit.id, body: { price: amount, effectiveFrom: start } },
          {
            onSuccess: (saved) => {
              setPrice('');
              setMarkup(saved.markup);
            },
          },
        );
      }}
    >
      <div className="w-32">
        <Input
          aria-label={t('prices.newPriceFor', { unit: name })}
          aria-invalid={problem ? true : undefined}
          inputMode="decimal"
          placeholder={t('prices.newPrice')}
          value={price}
          onChange={(event) => setPrice(event.target.value)}
        />
      </div>
      <Button type="submit" disabled={set.isPending}>
        {t('common.save')}
      </Button>
      <details className="basis-full">
        <summary className={`cursor-pointer rounded text-body text-link ${focusRing}`}>{t('prices.later')}</summary>
        <div className="mt-2">
          <DateField label={t('prices.startsOn')} value={start} onChange={setStart} />
        </div>
      </details>
      {(problem ?? serverProblem) && <p className={`${fieldError} basis-full`}>{problem ?? serverProblem}</p>}
      {markup?.status === 'above_cap' && (
        <p role="status" className={`${fieldError} basis-full`}>
          {t('prices.aboveCapWarned', { markup: markup.markupPercent, cap: markup.capPercent })}
        </p>
      )}
      {markup?.status === 'no_cost' && (
        <p role="status" className={`${fieldHint} basis-full`}>
          {t('prices.capNotChecked')}
        </p>
      )}
    </form>
  );
}

function PriceHistory({ prices, units }: { prices: PriceEntry[]; units: ProductUnit[] }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language as Language;
  const nameOf = (unitId: string) => {
    const unit = units.find((u) => u.id === unitId);
    return unit ? unitName(unit, language) : '';
  };
  return (
    <details className="mb-6">
      <summary className={`mb-2 cursor-pointer rounded text-body font-medium text-link ${focusRing}`}>
        {t('prices.history')}
      </summary>
      <Table label={t('prices.history')}>
        <thead>
          <tr>
            <Th>{t('units.unit')}</Th>
            <Th numeric>{t('prices.price')}</Th>
            <Th>{t('prices.starts')}</Th>
            <Th>{t('prices.status')}</Th>
            <Th>{t('prices.setBy')}</Th>
          </tr>
        </thead>
        <tbody>
          {prices.map((price) => (
            <tr key={price.id}>
              <Td>{nameOf(price.unitId)}</Td>
              <Td numeric>{Money.of(price.price).format(language)}</Td>
              <Td>
                <DateText value={price.effectiveFrom} dateTime />
              </Td>
              <Td>{t(`prices.statuses.${price.status}`)}</Td>
              <Td>
                {price.cancelledBy
                  ? t('prices.cancelledBy', { name: price.cancelledBy })
                  : (price.setBy ?? t('common.none'))}
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </details>
  );
}
