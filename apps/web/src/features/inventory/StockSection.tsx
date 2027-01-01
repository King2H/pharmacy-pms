import { formatExpiry, formatQuantity, Money, type StockLot } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { DetailList, EmptyState, Table, Td, Th } from '../../components/ui/index.js';
import { sectionHeading } from '../../components/ui/styles.js';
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
      <h2 id="stock-title" className={sectionHeading}>
        {t('stock.title', { branch: language === 'am' ? branch.nameAm : branch.nameEn })}
      </h2>
      <QueryState query={stock}>
        {(s) => (
          <>
            <DetailList
              items={[
                { label: t('stock.onHand'), value: quantity(s.onHand) },
                { label: t('stock.sellable'), value: quantity(s.sellable) },
              ]}
            />
            {s.lots.length === 0 ? (
              <EmptyState message={t('stock.none')} />
            ) : (
              <Table label={t('stock.lots')}>
                <thead>
                  <tr>
                    <Th>{t('stock.batch')}</Th>
                    <Th>{t('stock.expiry')}</Th>
                    <Th>{t('stock.location')}</Th>
                    <Th numeric>{t('stock.quantity')}</Th>
                    {s.lots.some((lot) => lot.unitCost !== null) && <Th numeric>{t('stock.unitCost')}</Th>}
                    <Th>{t('stock.state')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {s.lots.map((lot) => {
                    const state = lotState(lot, on);
                    return (
                      <tr key={`${lot.lotId}-${lot.location.id}`}>
                        <Td>{lot.batchNo}</Td>
                        <Td>{formatExpiry({ date: lot.expiryDate, precision: lot.expiryPrecision })}</Td>
                        <Td>{language === 'am' ? lot.location.nameAm : lot.location.nameEn}</Td>
                        <Td numeric>{quantity(lot.quantity)}</Td>
                        {lot.unitCost !== null && (
                          <Td numeric>{Money.of(lot.unitCost).format(language === 'am' ? 'am' : 'en', 4)}</Td>
                        )}
                        <Td>
                          {state === null ? (
                            t('stock.states.ok')
                          ) : (
                            <strong className="font-semibold text-danger">{t(`stock.states.${state}`)}</strong>
                          )}
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
          </>
        )}
      </QueryState>
    </section>
  );
}
