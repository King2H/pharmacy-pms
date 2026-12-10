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
      <h2 id="prices-title">{t('prices.title')}</h2>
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
                    <p className="field-hint">{t('prices.capNote', { percent: markupCapPercent })}</p>
                  )}
                  {baseCost && (
                    <p className="field-hint">
                      {t('prices.costNote', {
                        cost: baseCost.format(language, 4),
                        unit: base ? unitName(base, language) : '',
                      })}
                    </p>
                  )}
                  {sellable.length === 0 ? (
                    <p className="muted">{t('prices.noSellableUnit')}</p>
                  ) : (
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">{t('units.unit')}</th>
                          <th scope="col">{t('prices.current')}</th>
                          <th scope="col">{t('prices.perBaseUnit', { base: base ? unitName(base, language) : '' })}</th>
                          {baseCost && <th scope="col">{t('prices.markup')}</th>}
                          <th scope="col">{t('prices.scheduled')}</th>
                          {canChange && <th scope="col">{t('prices.change')}</th>}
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
                              <th scope="row">{unitName(unit, language)}</th>
                              <td>
                                {current ? money(current.price) : <span className="muted">{t('prices.notSet')}</span>}
                              </td>
                              <td>
                                {perBase
                                  ? perBase.format(language, perBase.round().equals(perBase) ? 2 : 4)
                                  : t('common.none')}
                                {dearer && <p className="field-error">{t('prices.packDearer')}</p>}
                              </td>
                              {baseCost && (
                                <td>
                                  {markup === null ? t('common.none') : `${markup} %`}
                                  {markup !== null && markup.startsWith('-') && (
                                    <p className="field-error">{t('prices.belowCost')}</p>
                                  )}
                                </td>
                              )}
                              <td>
                                <ul className="barcodes">
                                  {scheduled.map((price) => (
                                    <li key={price.id}>
                                      {money(price.price)} · <DateText value={price.effectiveFrom} dateTime />
                                      {canChange && (
                                        <button
                                          type="button"
                                          className="link"
                                          aria-label={t('prices.cancelFor', { unit: unitName(unit, language) })}
                                          onClick={() => cancel.mutate(price.id)}
                                        >
                                          {t('prices.cancel')}
                                        </button>
                                      )}
                                    </li>
                                  ))}
                                </ul>
                              </td>
                              {canChange && (
                                <td>
                                  <PriceForm productId={productId} unit={unit} />
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                  {cancel.error && (
                    <p role="alert" className="form-error">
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
      className="inline-form"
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
      <input
        aria-label={t('prices.newPriceFor', { unit: name })}
        aria-invalid={problem ? true : undefined}
        inputMode="decimal"
        placeholder={t('prices.newPrice')}
        value={price}
        onChange={(event) => setPrice(event.target.value)}
      />
      <details>
        <summary>{t('prices.later')}</summary>
        <DateField label={t('prices.startsOn')} value={start} onChange={setStart} />
      </details>
      <button type="submit" disabled={set.isPending}>
        {t('common.save')}
      </button>
      {(problem ?? serverProblem) && <p className="field-error">{problem ?? serverProblem}</p>}
      {markup?.status === 'above_cap' && (
        <p role="status" className="field-error">
          {t('prices.aboveCapWarned', { markup: markup.markupPercent, cap: markup.capPercent })}
        </p>
      )}
      {markup?.status === 'no_cost' && (
        <p role="status" className="field-hint">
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
    <details>
      <summary>{t('prices.history')}</summary>
      <table>
        <thead>
          <tr>
            <th scope="col">{t('units.unit')}</th>
            <th scope="col">{t('prices.price')}</th>
            <th scope="col">{t('prices.starts')}</th>
            <th scope="col">{t('prices.status')}</th>
            <th scope="col">{t('prices.setBy')}</th>
          </tr>
        </thead>
        <tbody>
          {prices.map((price) => (
            <tr key={price.id}>
              <td>{nameOf(price.unitId)}</td>
              <td>{Money.of(price.price).format(language)}</td>
              <td>
                <DateText value={price.effectiveFrom} dateTime />
              </td>
              <td>{t(`prices.statuses.${price.status}`)}</td>
              <td>
                {price.cancelledBy
                  ? t('prices.cancelledBy', { name: price.cancelledBy })
                  : (price.setBy ?? t('common.none'))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
