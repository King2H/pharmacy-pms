import { formatExpiry, formatQuantity, Money, type StockLot } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { today } from '../../lib/dates.js';
import { useSignedIn } from '../auth/index.js';
import { unitName, useUnits } from '../catalogue/index.js';
import { useStockOnHand } from './queries.js';

/** Why a lot cannot be sold now, if it cannot (#51): expired, blocked or recalled, or not at a sellable location. */
function lotState(lot: StockLot, on: string): 'expired' | 'blocked' | 'recalled' | 'notSellable' | null {
  if (lot.expiryDate < on) return 'expired';
  if (lot.batchStatus !== 'ok') return lot.batchStatus;
  return lot.location.kind === 'sellable' ? null : 'notSellable';
}

/**
 * What the signed-in branch holds of the product (#51, FR-INV-1): packs and loose units, lot by lot, first to
 * expire first, as the shelves should be picked. Expiry is shown as the pack prints it.
 */
export function StockSection({ productId }: { productId: string }) {
  const { t, i18n } = useTranslation();
  const { branch } = useSignedIn();
  const stock = useStockOnHand(productId);
  const units = useUnits(productId);
  const language = i18n.language;
  const packs = (units.data ?? []).map((unit) => ({ name: unitName(unit, language), factor: unit.factor }));
  const quantity = (base: number) => (packs.some((u) => u.factor === 1) ? formatQuantity(base, packs) : String(base));
  const on = today();
  return (
    <section aria-labelledby="stock-title">
      <h2 id="stock-title">{t('stock.title', { branch: language === 'am' ? branch.nameAm : branch.nameEn })}</h2>
      <QueryState query={stock}>
        {(s) => (
          <>
            <dl className="details">
              <div>
                <dt>{t('stock.onHand')}</dt>
                <dd>{quantity(s.onHand)}</dd>
              </div>
              <div>
                <dt>{t('stock.sellable')}</dt>
                <dd>{quantity(s.sellable)}</dd>
              </div>
            </dl>
            {s.lots.length === 0 ? (
              <p className="muted">{t('stock.none')}</p>
            ) : (
              <table>
                <caption className="visually-hidden">{t('stock.lots')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('stock.batch')}</th>
                    <th scope="col">{t('stock.expiry')}</th>
                    <th scope="col">{t('stock.location')}</th>
                    <th scope="col">{t('stock.quantity')}</th>
                    {s.lots.some((lot) => lot.unitCost !== null) && <th scope="col">{t('stock.unitCost')}</th>}
                    <th scope="col">{t('stock.state')}</th>
                  </tr>
                </thead>
                <tbody>
                  {s.lots.map((lot) => {
                    const state = lotState(lot, on);
                    return (
                      <tr key={`${lot.lotId}-${lot.location.id}`}>
                        <td>{lot.batchNo}</td>
                        <td>{formatExpiry({ date: lot.expiryDate, precision: lot.expiryPrecision })}</td>
                        <td>{language === 'am' ? lot.location.nameAm : lot.location.nameEn}</td>
                        <td>{quantity(lot.quantity)}</td>
                        {lot.unitCost !== null && (
                          <td>{Money.of(lot.unitCost).format(language === 'am' ? 'am' : 'en', 4)}</td>
                        )}
                        <td>
                          {state === null ? (
                            t('stock.states.ok')
                          ) : (
                            <strong className="form-error">{t(`stock.states.${state}`)}</strong>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </>
        )}
      </QueryState>
    </section>
  );
}
