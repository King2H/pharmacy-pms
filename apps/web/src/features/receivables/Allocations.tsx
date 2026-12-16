import { AMOUNT_PATTERN, Money, type OpenSalesResponse } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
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
    <fieldset>
      <legend>{t('receivables.allocation')}</legend>
      {canChoose && (
        <div className="inline-options">
          <label>
            <input
              type="radio"
              name="allocation"
              checked={choice.oldestFirst}
              onChange={() => onChange({ ...choice, oldestFirst: true })}
            />
            {t('receivables.oldestFirst')}
          </label>
          <label>
            <input
              type="radio"
              name="allocation"
              checked={!choice.oldestFirst}
              onChange={() => onChange({ ...choice, oldestFirst: false })}
            />
            {t('receivables.chooseSales')}
          </label>
        </div>
      )}
      {sales.length === 0 ? (
        <p className="muted">{t('receivables.noOpenSales')}</p>
      ) : (
        <div className="table-scroll">
          <table aria-label={t('receivables.openSales')}>
            <thead>
              <tr>
                {!choice.oldestFirst && <th scope="col">{t('receivables.settleIt')}</th>}
                <th scope="col">{t('receivables.sale')}</th>
                <th scope="col">{t('receivables.saleDate')}</th>
                <th scope="col">{t('receivables.dueDate')}</th>
                <th scope="col" className="number">
                  {t('receivables.owed')}
                </th>
                <th scope="col" className="number">
                  {t('receivables.gets')}
                </th>
              </tr>
            </thead>
            <tbody>
              {sales.map((sale) => {
                const row = rowOf(choice, sale);
                const error = rowError(t, choice, sale);
                return (
                  <tr key={sale.saleId}>
                    {!choice.oldestFirst && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={t('receivables.settleSale', { number: sale.number })}
                          checked={row.selected}
                          onChange={(event) => update(sale, { selected: event.target.checked })}
                        />
                      </td>
                    )}
                    <td>
                      <code>{sale.number}</code>
                    </td>
                    <td>
                      <DateText value={sale.businessDate} />
                    </td>
                    <td>
                      <DateText value={sale.dueDate} />
                    </td>
                    <td className="number">{birr(sale.owed)}</td>
                    <td className="number">
                      {choice.oldestFirst ? (
                        birr((preview.get(sale.saleId) ?? Money.zero).toFixed())
                      ) : (
                        <>
                          <input
                            inputMode="decimal"
                            aria-label={t('receivables.amountFor', { number: sale.number })}
                            aria-invalid={error ? true : undefined}
                            disabled={!row.selected}
                            value={row.amount}
                            onChange={(event) => update(sale, { amount: event.target.value })}
                          />
                          {error && <p className="field-error">{error}</p>}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <dl className="details" aria-label={t('receivables.allocationSummary')}>
        <div>
          <dt>{t('receivables.toSales')}</dt>
          <dd>{birr(allocated.toFixed())}</dd>
        </div>
        <div>
          <dt>{t('receivables.onAccount')}</dt>
          <dd>{birr((available.lessThan(allocated) ? Money.zero : available.minus(allocated)).toFixed())}</dd>
        </div>
      </dl>
    </fieldset>
  );
}
