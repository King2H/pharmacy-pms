import { AMOUNT_PATTERN, Money, type OpenSalesResponse } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { Input, Radio, Td, Th } from '../../components/ui/index.js';
import { fieldError, focusRing, innerTable, legend } from '../../components/ui/styles.js';
import { useBirr } from '../shifts/index.js';

export type OpenSale = OpenSalesResponse['sales'][number];

interface Row {
  selected: boolean;
  amount: string;
}

/** How a payment goes to the customer's open sales: the oldest first, or as chosen sale by sale. */
export interface AllocationChoice {
  oldestFirst: boolean;
  rows: Record<string, Row>;
}

export const OLDEST_FIRST: AllocationChoice = { oldestFirst: true, rows: {} };

export const isAmount = (value: string) => AMOUNT_PATTERN.test(value.trim()) && !value.includes('-');

const rowOf = (choice: AllocationChoice, sale: OpenSale): Row =>
  choice.rows[sale.saleId] ?? { selected: false, amount: sale.owed };

function rowError(t: TFunction, choice: AllocationChoice, sale: OpenSale): string | undefined {
  const row = rowOf(choice, sale);
  if (choice.oldestFirst || !row.selected) return undefined;
  if (!isAmount(row.amount) || !Money.of(row.amount).isPositive()) return t('receivables.amountInvalid');
  if (Money.of(sale.owed).lessThan(Money.of(row.amount))) return t('receivables.moreThanOwed');
  return undefined;
}

const chosen = (choice: AllocationChoice, sales: readonly OpenSale[]) =>
  sales.filter((sale) => rowOf(choice, sale).selected);

/** What the oldest sales would get from this much, as the API allocates it. */
export function oldestFirst(sales: readonly OpenSale[], available: Money): Map<string, Money> {
  const shares = new Map<string, Money>();
  let left = available;
  for (const sale of sales) {
    if (!left.isPositive()) break;
    const owed = Money.of(sale.owed);
    const share = owed.lessThan(left) ? owed : left;
    shares.set(sale.saleId, share);
    left = left.minus(share);
  }
  return shares;
}

/** The request's allocations: null lets the API take the oldest first. */
export function allocationsOf(choice: AllocationChoice, sales: readonly OpenSale[]) {
  if (choice.oldestFirst) return null;
  return chosen(choice, sales).map((sale) => ({ saleId: sale.saleId, amount: rowOf(choice, sale).amount.trim() }));
}

/** What the choice gives the sales, when every chosen amount reads. */
function allocatedTotal(choice: AllocationChoice, sales: readonly OpenSale[], available: Money): Money {
  if (choice.oldestFirst) return Money.sum([...oldestFirst(sales, available).values()]);
  return Money.sum(
    chosen(choice, sales)
      .map((sale) => rowOf(choice, sale).amount)
      .filter(isAmount)
      .map((amount) => Money.of(amount)),
  );
}

/** Why the choice cannot be sent, if it cannot. */
export function allocationProblem(
  t: TFunction,
  choice: AllocationChoice,
  sales: readonly OpenSale[],
  available: Money,
): string | undefined {
  if (sales.some((sale) => rowError(t, choice, sale) !== undefined)) return t('receivables.fixAllocations');
  if (available.lessThan(allocatedTotal(choice, sales, available))) return t('receivables.moreThanPayment');
  return undefined;
}

/**
 * The customer's open credit sales, oldest first, and what this payment gives each (#128). By default the oldest
 * are settled first; a finance user may choose instead. What is not given to a sale stays on account.
 */
export function AllocationFields({
  sales,
  available,
  choice,
  onChange,
  canChoose,
}: {
  sales: readonly OpenSale[];
  /** What there is to allocate: the payment, or what it still keeps on account. */
  available: Money;
  choice: AllocationChoice;
  onChange: (choice: AllocationChoice) => void;
  canChoose: boolean;
}) {
  const { t } = useTranslation();
  const birr = useBirr();
  const preview = oldestFirst(sales, available);
  const allocated = allocatedTotal(choice, sales, available);
  const update = (sale: OpenSale, change: Partial<Row>) =>
    onChange({ ...choice, rows: { ...choice.rows, [sale.saleId]: { ...rowOf(choice, sale), ...change } } });
  return (
    <fieldset className="m-0 mb-6 min-w-0 rounded-lg border border-border bg-surface p-4 shadow-card sm:p-6">
      <legend className={legend}>{t('receivables.allocation')}</legend>
      {canChoose && (
        <div className="mb-4 flex flex-wrap gap-x-6 gap-y-2">
          <Radio
            name="allocation"
            label={t('receivables.oldestFirst')}
            checked={choice.oldestFirst}
            onChange={() => onChange({ ...choice, oldestFirst: true })}
          />
          <Radio
            name="allocation"
            label={t('receivables.chooseSales')}
            checked={!choice.oldestFirst}
            onChange={() => onChange({ ...choice, oldestFirst: false })}
          />
        </div>
      )}
      {sales.length === 0 ? (
        <p className="mt-0 mb-4 text-body text-text-muted">{t('receivables.noOpenSales')}</p>
      ) : (
        <div className="mb-4 overflow-x-auto rounded-lg border border-border">
          <table aria-label={t('receivables.openSales')} className={innerTable}>
            <thead>
              <tr>
                {!choice.oldestFirst && <Th>{t('receivables.settleIt')}</Th>}
                <Th>{t('receivables.sale')}</Th>
                <Th>{t('receivables.saleDate')}</Th>
                <Th>{t('receivables.dueDate')}</Th>
                <Th numeric>{t('receivables.owed')}</Th>
                <Th numeric>{t('receivables.gets')}</Th>
              </tr>
            </thead>
            <tbody>
              {sales.map((sale) => {
                const row = rowOf(choice, sale);
                const error = rowError(t, choice, sale);
                return (
                  <tr key={sale.saleId}>
                    {!choice.oldestFirst && (
                      <Td>
                        <input
                          type="checkbox"
                          className={`m-0 size-5 cursor-pointer p-0 accent-primary ${focusRing}`}
                          aria-label={t('receivables.settleSale', { number: sale.number })}
                          checked={row.selected}
                          onChange={(event) => update(sale, { selected: event.target.checked })}
                        />
                      </Td>
                    )}
                    <Td>
                      <code>{sale.number}</code>
                    </Td>
                    <Td>
                      <DateText value={sale.businessDate} />
                    </Td>
                    <Td>
                      <DateText value={sale.dueDate} />
                    </Td>
                    <Td numeric>{birr(sale.owed)}</Td>
                    <Td numeric>
                      {choice.oldestFirst ? (
                        birr((preview.get(sale.saleId) ?? Money.zero).toFixed())
                      ) : (
                        <div className="ml-auto flex w-36 flex-col gap-1 text-left">
                          <Input
                            inputMode="decimal"
                            aria-label={t('receivables.amountFor', { number: sale.number })}
                            aria-invalid={error ? true : undefined}
                            disabled={!row.selected}
                            value={row.amount}
                            onChange={(event) => update(sale, { amount: event.target.value })}
                          />
                          {error && <p className={`${fieldError} whitespace-normal`}>{error}</p>}
                        </div>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <dl aria-label={t('receivables.allocationSummary')} className="m-0 grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-border px-4 py-2">
          <dt className="text-small text-text-muted">{t('receivables.toSales')}</dt>
          <dd className="m-0 text-body font-semibold text-text tabular-nums">{birr(allocated.toFixed())}</dd>
        </div>
        <div className="rounded-lg border border-border px-4 py-2">
          <dt className="text-small text-text-muted">{t('receivables.onAccount')}</dt>
          <dd className="m-0 text-body font-semibold text-text tabular-nums">
            {birr((available.lessThan(allocated) ? Money.zero : available.minus(allocated)).toFixed())}
          </dd>
        </div>
      </dl>
    </fieldset>
  );
}
