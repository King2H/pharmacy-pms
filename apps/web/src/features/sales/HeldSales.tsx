import type { HeldSale } from '@pms/shared';
import { useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { errorMessage } from '../../lib/errors.js';
import { unitName } from '../catalogue/index.js';
import { useDiscardHeldSale, useHeldSales, useRemoveStaleHeldSales } from './queries.js';

/**
 * The branch's held sales at the counter (#91): found by search (the note, who held it, a product), newest first,
 * each recalled or removed. Those held longer than `pos.held_sale_days` are marked stale and can be removed together.
 * A sale is recalled only onto an empty counter, so nothing being rung up is lost.
 */
export function HeldSales({
  searchRef,
  canRecall,
  recalling,
  onRecall,
  onClose,
}: {
  searchRef: RefObject<HTMLInputElement | null>;
  canRecall: boolean;
  recalling: boolean;
  onRecall: (held: HeldSale) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState('');
  const held = useHeldSales(search);
  const discard = useDiscardHeldSale();
  const removeStale = useRemoveStaleHeldSales();
  const failure = discard.error ?? removeStale.error;

  return (
    <section
      aria-labelledby="held-title"
      className="held-sales"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id="held-title">{t('held.title')}</h2>
      <label>
        {t('held.search')}
        <input
          ref={searchRef}
          type="search"
          autoFocus
          value={search}
          placeholder={t('held.searchHint')}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      {!canRecall && <p className="muted">{t('held.finishFirst')}</p>}
      {failure && (
        <p role="alert" className="form-error">
          {errorMessage(t, failure)}
        </p>
      )}
      <QueryState query={held}>
        {({ heldSales, total, stale, staleAfterDays }) => (
          <>
            {stale > 0 && (
              <p className="notice">
                {t('held.stale', { count: stale, days: staleAfterDays })}{' '}
                <button type="button" disabled={removeStale.isPending} onClick={() => removeStale.mutate()}>
                  {t('held.removeStale', { count: stale })}
                </button>
              </p>
            )}
            {heldSales.length === 0 ? (
              <p className="muted">{t(search.trim() ? 'held.noneFound' : 'held.none')}</p>
            ) : (
              <table aria-label={t('held.list')}>
                <thead>
                  <tr>
                    <th scope="col">{t('held.note')}</th>
                    <th scope="col">{t('held.items')}</th>
                    <th scope="col">{t('held.heldBy')}</th>
                    <th scope="col">{t('held.heldAt')}</th>
                    <th scope="col">
                      <span className="visually-hidden">{t('held.actions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {heldSales.map((sale) => {
                    const name = sale.note || t('held.noNote');
                    return (
                      <tr key={sale.id}>
                        <th scope="row">
                          {name} {sale.stale && <span className="badge urgent">{t('held.staleBadge')}</span>}
                        </th>
                        <td>
                          {sale.lines
                            .map((line) =>
                              t('held.item', {
                                product: line.product.brandName,
                                quantity: line.quantity,
                                unit: unitName(line.unit, i18n.language),
                              }),
                            )
                            .join(', ')}
                        </td>
                        <td>{sale.heldBy.name}</td>
                        <td>
                          <DateText value={sale.heldAt} dateTime />
                        </td>
                        <td className="actions">
                          <button
                            type="button"
                            disabled={!canRecall || recalling}
                            onClick={() => onRecall(sale)}
                            aria-label={t('held.recallOne', { name })}
                          >
                            {t('held.recall')}
                          </button>
                          <button
                            type="button"
                            disabled={discard.isPending}
                            onClick={() => discard.mutate(sale.id)}
                            aria-label={t('held.discardOne', { name })}
                          >
                            {t('held.discard')}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {total > heldSales.length && <p className="muted">{t('held.more', { count: total - heldSales.length })}</p>}
          </>
        )}
      </QueryState>
      <button type="button" onClick={onClose}>
        {t('held.close')}
      </button>
    </section>
  );
}
