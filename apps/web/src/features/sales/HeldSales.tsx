import type { HeldSale } from '@pms/shared';
import { useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { Badge, Button, Notice, Td, Th } from '../../components/ui/index.js';
import { control, formAlert } from '../../components/ui/styles.js';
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
      className="mb-4 flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 shadow-card"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id="held-title" className="m-0 text-section font-semibold text-text">
        {t('held.title')}
      </h2>
      <label className="m-0 flex max-w-md min-w-0 flex-col gap-1 text-body font-semibold text-text">
        {t('held.search')}
        <input
          className={control}
          ref={searchRef}
          type="search"
          autoFocus
          value={search}
          placeholder={t('held.searchHint')}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      {!canRecall && <p className="m-0 text-body text-text-muted">{t('held.finishFirst')}</p>}
      {failure && (
        <p role="alert" className={formAlert}>
          {errorMessage(t, failure)}
        </p>
      )}
      <QueryState query={held}>
        {({ heldSales, total, stale, staleAfterDays }) => (
          <>
            {stale > 0 && (
              <Notice
                tone="warning"
                standing
                action={
                  <Button disabled={removeStale.isPending} onClick={() => removeStale.mutate()}>
                    {t('held.removeStale', { count: stale })}
                  </Button>
                }
              >
                {t('held.stale', { count: stale, days: staleAfterDays })}
              </Notice>
            )}
            {heldSales.length === 0 ? (
              <p className="m-0 text-body text-text-muted">{t(search.trim() ? 'held.noneFound' : 'held.none')}</p>
            ) : (
              <div className="relative overflow-x-auto rounded-lg border border-border">
                <table aria-label={t('held.list')} className="w-full border-collapse bg-surface text-data text-text">
                  <thead>
                    <tr>
                      <Th>{t('held.note')}</Th>
                      <Th>{t('held.items')}</Th>
                      <Th>{t('held.heldBy')}</Th>
                      <Th>{t('held.heldAt')}</Th>
                      <Th>
                        <span className="visually-hidden">{t('held.actions')}</span>
                      </Th>
                    </tr>
                  </thead>
                  <tbody>
                    {heldSales.map((sale) => {
                      const name = sale.note || t('held.noNote');
                      return (
                        <tr key={sale.id}>
                          <Th scope="row">
                            {name} {sale.stale && <Badge tone="danger">{t('held.staleBadge')}</Badge>}
                          </Th>
                          <Td>
                            {sale.lines
                              .map((line) =>
                                t('held.item', {
                                  product: line.product.brandName,
                                  quantity: line.quantity,
                                  unit: unitName(line.unit, i18n.language),
                                }),
                              )
                              .join(', ')}
                          </Td>
                          <Td>{sale.heldBy.name}</Td>
                          <Td>
                            <DateText value={sale.heldAt} dateTime />
                          </Td>
                          <Td>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                disabled={!canRecall || recalling}
                                onClick={() => onRecall(sale)}
                                aria-label={t('held.recallOne', { name })}
                              >
                                {t('held.recall')}
                              </Button>
                              <Button
                                disabled={discard.isPending}
                                onClick={() => discard.mutate(sale.id)}
                                aria-label={t('held.discardOne', { name })}
                              >
                                {t('held.discard')}
                              </Button>
                            </div>
                          </Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {total > heldSales.length && (
              <p className="m-0 text-body text-text-muted">{t('held.more', { count: total - heldSales.length })}</p>
            )}
          </>
        )}
      </QueryState>
      <div>
        <Button onClick={onClose}>{t('held.close')}</Button>
      </div>
    </section>
  );
}
