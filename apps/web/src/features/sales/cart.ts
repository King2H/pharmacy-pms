import {
  AMOUNT_PATTERN,
  changeDue,
  Money,
  saleTotals,
  withinDiscountLimit,
  type CounterProduct,
  type Discount,
  type HeldSale,
  type HoldSaleRequest,
  type PaymentMethod,
  type PrescriptionItem,
  type SaleTotals,
} from '@pms/shared';

/** One line of the sale being rung up: a product as the counter read it, in one of its units. */
export interface CartLine {
  product: CounterProduct;
  unitId: string;
  quantity: number;
  /** The line's discount as typed: "5%" or an amount in birr; blank for none. */
  discount: string;
}

const PERCENT = /^(\d{1,3}(?:\.\d{1,2})?)\s*%$/;

/**
 * A discount as typed at the counter: "5%" (or "12.5 %") is a percent, a number is birr; blank is none. Anything else,
 * nothing, or more than 100% is not a discount ('invalid').
 */
export function parseDiscount(text: string): Discount | null | 'invalid' {
  const value = text.trim();
  if (value === '') return null;
  const percent = PERCENT.exec(value)?.[1];
  if (percent !== undefined) {
    const share = Money.of(percent);
    return share.isPositive() && !share.greaterThan(Money.of('100')) ? { percent } : 'invalid';
  }
  const amount = amountOf(value);
  return amount?.isPositive() ? { amount: value } : 'invalid';
}

const discountOr = (text: string) => {
  const discount = parseDiscount(text);
  return discount === 'invalid' ? null : discount;
};

const unitOf = (line: CartLine) => line.product.units.find((unit) => unit.id === line.unitId);

/** Base units a line takes. */
export const baseQuantity = (line: CartLine) => line.quantity * (unitOf(line)?.factor ?? 1);

/**
 * Adds a product: the scanned unit if known, else its smallest priced unit. The same product in the same unit adds
 * one to that line instead of a second line. A product with no priced unit is not added (null).
 */
export function addProduct(
  lines: readonly CartLine[],
  product: CounterProduct,
  unitId: string | null,
): CartLine[] | null {
  const unit = product.units.find((u) => u.id === unitId) ?? product.units[0];
  if (!unit) return null;
  const index = lines.findIndex((line) => line.product.id === product.id && line.unitId === unit.id);
  if (index >= 0)
    return lines.map((line, i) => (i === index ? { ...line, product, quantity: line.quantity + 1 } : line));
  return [...lines, { product, unitId: unit.id, quantity: 1, discount: '' }];
}

/** How a line stands against the sale's prescription (#112): the item it dispenses, or why it cannot be sold. */
export interface LineDispensing {
  item: PrescriptionItem | null;
  /** `prescription`: an Rx or controlled line with no item to give it from; `balance`: more than its item has left. */
  issue: 'prescription' | 'balance' | null;
}

const prescribes = (item: PrescriptionItem, product: CounterProduct) =>
  item.product ? item.product.id === product.id : item.generic?.id === product.genericId;

/**
 * Links each line to an item of the prescription that prescribes its product (the product itself, or a brand of the
 * generic), in line order, taking from the first item with enough left. Any line may dispense an item; an Rx or
 * controlled one must, so it is sold only on a prescription.
 */
export function dispensing(lines: readonly CartLine[], items: readonly PrescriptionItem[]): LineDispensing[] {
  const left = new Map(items.map((item) => [item.id, item.balance]));
  return lines.map((line) => {
    const quantity = baseQuantity(line);
    const candidates = items.filter((item) => prescribes(item, line.product));
    const item = candidates.find((candidate) => (left.get(candidate.id) ?? 0) >= quantity);
    if (item) {
      left.set(item.id, (left.get(item.id) ?? 0) - quantity);
      return { item, issue: null };
    }
    const first = candidates[0];
    if (first) return { item: first, issue: 'balance' };
    return { item: null, issue: line.product.productClass === 'otc' ? null : 'prescription' };
  });
}

/** What is left to sell of the line's product once every line of that product is taken, in base units. */
export function stockLeft(lines: readonly CartLine[], line: CartLine): number {
  const taken = lines.filter((l) => l.product.id === line.product.id).reduce((sum, l) => sum + baseQuantity(l), 0);
  return line.product.sellable - taken;
}

/**
 * The sale's figures as the server will record them (tax is included in prices, so it does not change the total).
 * A discount that is not one counts as none until it is corrected.
 */
export function cartTotals(lines: readonly CartLine[], cashRounding: string | null, saleDiscount = ''): SaleTotals {
  return saleTotals(
    lines.map((line) => ({
      unitPrice: unitOf(line)?.price ?? '0',
      quantity: line.quantity,
      taxRate: '0',
      discount: discountOr(line.discount),
    })),
    cashRounding,
    discountOr(saleDiscount),
  );
}

/** What is wrong with the discounts as typed, if anything: each line's, then the sale's. */
export function discountIssues(
  lines: readonly CartLine[],
  saleDiscount: string,
  totals: SaleTotals,
): { lines: boolean[]; sale: boolean } {
  return {
    lines: lines.map(
      (line, index) => parseDiscount(line.discount) === 'invalid' || totals.excessiveLines.includes(index),
    ),
    sale:
      parseDiscount(saleDiscount) === 'invalid' ||
      totals.excessiveSaleDiscount ||
      (lines.length > 0 && totals.subtotal.isZero()),
  };
}

/** Whether the sale's discounts need a second user's approval: above the seller's limit (null: no limit). */
export const needsApproval = (totals: SaleTotals, limitPercent: string | null) =>
  totals.discountTotal.isPositive() && !withinDiscountLimit(totals, limitPercent);

const plain = (value: string) => (value.includes('.') ? value.replace(/\.?0+$/, '') : value);

/** A discount as the counter types it: "5%" or "3", whatever trailing zeros it was stored with. */
export function discountText(discount: Discount | null): string {
  if (!discount) return '';
  return 'percent' in discount ? `${plain(discount.percent)}%` : plain(discount.amount);
}

/**
 * The sale on the counter as it is held (#91): its lines and discounts, and a note. Null while a discount as typed
 * is not one: it is corrected first, so nothing typed is lost.
 */
export function holdRequest(lines: readonly CartLine[], saleDiscount: string, note: string): HoldSaleRequest | null {
  const parsed = [saleDiscount, ...lines.map((line) => line.discount)].map(parseDiscount);
  if (parsed.includes('invalid')) return null;
  const [sale, ...own] = parsed as (Discount | null)[];
  return {
    note: note.trim(),
    ...(sale ? { discount: sale } : {}),
    lines: lines.map((line, index) => {
      const discount = own[index];
      return { unitId: line.unitId, quantity: line.quantity, ...(discount ? { discount } : {}) };
    }),
  };
}

/**
 * A recalled sale back on the counter, with its products as the counter reads them now: a unit that no longer sells
 * or has no price is left out, by product name.
 */
export function recalledCart(
  held: {
    lines: readonly (Pick<HeldSale['lines'][number], 'product' | 'unit' | 'quantity'> & {
      discount?: Discount | null;
    })[];
    discount?: Discount | null;
  },
  products: ReadonlyMap<string, CounterProduct | null>,
): { lines: CartLine[]; saleDiscount: string; dropped: string[] } {
  const lines: CartLine[] = [];
  const dropped: string[] = [];
  for (const line of held.lines) {
    const product = products.get(line.product.id);
    if (product?.units.some((unit) => unit.id === line.unit.id)) {
      lines.push({
        product,
        unitId: line.unit.id,
        quantity: line.quantity,
        discount: discountText(line.discount ?? null),
      });
    } else dropped.push(line.product.brandName);
  }
  return { lines, saleDiscount: discountText(held.discount ?? null), dropped };
}

/** A payment being taken: amounts as typed. */
export interface PaymentRow {
  method: Pick<PaymentMethod, 'id' | 'kind' | 'requiresReference'>;
  amount: string;
  reference: string;
  /** Who paid, by name or phone, for a payment with a reference (#122). */
  payer: string;
  tendered: string;
}

const isAmount = (value: string) => AMOUNT_PATTERN.test(value.trim()) && !value.trim().startsWith('-');

/** A typed amount, or none: blank or not an amount. */
export const amountOf = (value: string): Money | null => (isAmount(value) ? Money.of(value.trim()) : null);

/** A single payment with no amount typed pays the whole total. */
export function paymentAmounts(rows: readonly PaymentRow[], total: Money): (Money | null)[] {
  if (rows.length === 1 && rows[0]?.amount.trim() === '') return [total];
  return rows.map((row) => amountOf(row.amount));
}

/** What is still to pay (negative: paid too much). */
export function remaining(rows: readonly PaymentRow[], total: Money): Money {
  return total.minus(Money.sum(paymentAmounts(rows, total).map((amount) => amount ?? Money.zero)));
}

/** The change for a cash row, if what was tendered covers its amount. */
export function changeFor(row: PaymentRow, amount: Money | null): Money | null {
  const tendered = amountOf(row.tendered);
  return amount && tendered ? changeDue(amount.toFixed(), tendered.toFixed()) : null;
}

export type PaymentIssue = 'amount' | 'reference' | 'tendered';

/** What is wrong with each payment row before the sale is sent, if anything. */
export function paymentIssues(rows: readonly PaymentRow[], total: Money): (PaymentIssue | null)[] {
  const amounts = paymentAmounts(rows, total);
  return rows.map((row, index) => {
    const amount = amounts[index];
    if (!amount?.isPositive()) return 'amount';
    if (row.method.requiresReference && row.reference.trim() === '') return 'reference';
    if (row.method.kind === 'cash' && row.tendered.trim() !== '' && changeFor(row, amount) === null) return 'tendered';
    return null;
  });
}
