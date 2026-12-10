import {
  BATCH_NO_PATTERN,
  daysBetween,
  EXPIRY_WARNING_DAYS,
  importSummary,
  MAX_QUANTITY,
  Money,
  parseExpiry,
  searchKey,
  type Expiry,
  type OpeningStockColumn,
  type OpeningStockIssue,
  type OpeningStockIssueCode,
  type OpeningStockReport,
  type OpeningStockRow,
} from '@pms/shared';
import type { BranchLocation } from '../organization/index.js';
import type { UnitLookup, UnitRef } from '../catalogue/index.js';
import { isExpired } from './stock.policy.js';

/** What the rows are checked against: the products and units they name, the branch, and the business date. */
export interface OpeningStockLookups {
  units: UnitLookup;
  locations: readonly BranchLocation[];
  /** Products the branch already holds stock of. */
  withStock: ReadonlySet<string>;
  today: string;
}

/** A row that passed: one lot to receive. */
export interface OpeningStockLine {
  row: number;
  productId: string;
  unitId: string;
  /** In the unit counted, as entered. */
  quantity: number;
  baseQuantity: number;
  /** Per unit counted, as entered. */
  unitCost: string;
  /** Per base unit, rounded to 4 places: the lot's cost. */
  baseUnitCost: string;
  batchNo: string;
  expiry: Expiry;
  mfgDate: string | null;
  locationId: string;
}

export interface OpeningStockPlan {
  report: OpeningStockReport;
  lines: OpeningStockLine[];
}

const MESSAGES: Record<OpeningStockIssueCode, string> = {
  required: 'Required',
  invalid: 'Not a valid value',
  product_required: 'Give the product code or a barcode',
  not_found: 'Not found',
  inactive: 'Inactive: activate it first',
  expired_sellable: 'Expired: bring it in at a quarantine location, or leave it out',
  made_after_expiry: 'The manufacturing date is not before the expiry',
  expires_soon: `Expires within ${EXPIRY_WARNING_DAYS} days`,
  has_stock: 'The branch already holds stock of this product',
  duplicate_row: 'The same product, batch and location is on another row',
};

const WARNINGS = new Set<OpeningStockIssueCode>(['expires_soon', 'has_stock', 'duplicate_row']);

const WHOLE = /^\d{1,10}$/;
const COST = /^\d{1,10}(\.\d{1,4})?$/;

/** Reads every row: the report, and the lines to post if no row has an error. */
export function planOpeningStock(rows: readonly OpeningStockRow[], lookups: OpeningStockLookups): OpeningStockPlan {
  const unitsByProduct = new Map<string, UnitRef[]>();
  const productByCode = new Map<string, string>();
  for (const unit of lookups.units.units) {
    unitsByProduct.set(unit.productId, [...(unitsByProduct.get(unit.productId) ?? []), unit]);
    productByCode.set(unit.internalCode, unit.productId);
  }
  const unitById = new Map(lookups.units.units.map((unit) => [unit.unitId, unit]));
  const unitByBarcode = new Map(lookups.units.barcodes.map((b) => [b.barcode, unitById.get(b.unitId)]));
  const active = lookups.locations.filter((location) => location.isActive);
  const locationByName = new Map<string, BranchLocation>();
  for (const location of active) {
    locationByName.set(searchKey(location.nameEn), location);
    locationByName.set(searchKey(location.nameAm), location);
  }
  const defaultLocation =
    active.find((location) => location.kind === 'sellable' && location.isDefault) ??
    active.find((location) => location.kind === 'sellable');

  const issues: OpeningStockIssue[] = [];
  const lines: OpeningStockLine[] = [];
  const seen = new Map<string, number>();

  rows.forEach((cells, index) => {
    const row = cells.row ?? index + 2;
    const cell = (column: OpeningStockColumn) => cells[column]?.trim() ?? '';
    let valid = true;
    const report = (column: OpeningStockColumn | null, code: OpeningStockIssueCode, value: string | null = null) => {
      const severity = WARNINGS.has(code) ? 'warning' : 'error';
      if (severity === 'error') valid = false;
      issues.push({ row, column, severity, code, value, message: MESSAGES[code] });
    };

    // The product, by code or barcode (both must agree), and the unit counted.
    const code = cell('product_code').toUpperCase();
    const barcode = cell('barcode');
    let productId: string | undefined;
    let unit: UnitRef | undefined;
    if (code === '' && barcode === '') report('product_code', 'product_required');
    if (code !== '') {
      productId = productByCode.get(code);
      if (!productId) report('product_code', 'not_found', code);
    }
    if (barcode !== '' && valid) {
      unit = unitByBarcode.get(barcode);
      if (!unit) report('barcode', 'not_found', barcode);
      else if (productId && unit.productId !== productId) report('barcode', 'invalid', barcode);
      else productId = unit.productId;
    }
    const units = productId ? (unitsByProduct.get(productId) ?? []) : [];
    const unitName = cell('unit');
    if (productId && unitName !== '') {
      const key = searchKey(unitName);
      unit = units.find((u) => searchKey(u.nameEn) === key || (u.nameAm !== null && searchKey(u.nameAm) === key));
      if (!unit) report('unit', 'not_found', unitName);
    } else if (productId && !unit) unit = units.find((u) => u.factor === 1);
    if (productId && units[0] && !units[0].productActive) report('product_code', 'inactive', units[0].internalCode);
    else if (unit && !unit.unitActive) report('unit', 'inactive', unit.nameEn);

    const required = (column: OpeningStockColumn) => {
      const value = cell(column);
      if (value === '') report(column, 'required');
      return value;
    };

    const quantityCell = required('quantity');
    const quantity = WHOLE.test(quantityCell) ? Number(quantityCell) : NaN;
    if (quantityCell !== '' && !(quantity > 0)) report('quantity', 'invalid', quantityCell);
    const baseQuantity = unit ? quantity * unit.factor : NaN;
    if (quantity > 0 && unit && baseQuantity > MAX_QUANTITY) report('quantity', 'invalid', quantityCell);

    const batchNo = required('batch_no').toUpperCase();
    if (batchNo !== '' && !BATCH_NO_PATTERN.test(batchNo)) report('batch_no', 'invalid', cell('batch_no'));

    const expiryCell = required('expiry');
    const expiry = expiryCell === '' ? null : parseExpiry(expiryCell);
    if (expiryCell !== '' && !expiry) report('expiry', 'invalid', expiryCell);

    const mfgCell = cell('mfg_date');
    const made = mfgCell === '' ? null : parseExpiry(mfgCell);
    // A month and year of manufacture is the first day of that month.
    const mfgDate = made ? (made.precision === 'day' ? made.date : `${made.date.slice(0, 8)}01`) : null;
    if (mfgCell !== '' && (!mfgDate || mfgDate > lookups.today)) report('mfg_date', 'invalid', mfgCell);
    else if (mfgDate && expiry && mfgDate >= expiry.date) report('mfg_date', 'made_after_expiry', mfgCell);

    const costCell = required('unit_cost');
    if (costCell !== '' && !COST.test(costCell)) report('unit_cost', 'invalid', costCell);

    const locationCell = cell('location');
    const location = locationCell === '' ? defaultLocation : locationByName.get(searchKey(locationCell));
    if (!location) report('location', 'not_found', locationCell === '' ? null : locationCell);

    if (expiry && location && isExpired(expiry.date, lookups.today) && location.kind !== 'quarantine') {
      report('expiry', 'expired_sellable', expiryCell);
    } else if (expiry && !isExpired(expiry.date, lookups.today)) {
      if (daysBetween(lookups.today, expiry.date) <= EXPIRY_WARNING_DAYS) report('expiry', 'expires_soon', expiryCell);
    }
    if (productId && lookups.withStock.has(productId)) report('product_code', 'has_stock', code || barcode);

    if (productId && expiry && location && batchNo !== '') {
      const key = `${productId}|${batchNo}|${expiry.date}|${location.id}`;
      const earlier = seen.get(key);
      if (earlier !== undefined) report('batch_no', 'duplicate_row', String(earlier));
      else seen.set(key, row);
    }

    if (valid && productId && unit && expiry && location) {
      lines.push({
        row,
        productId,
        unitId: unit.unitId,
        quantity,
        baseQuantity,
        unitCost: Money.of(costCell).toFixed(4),
        baseUnitCost: Money.of(costCell).dividedBy(unit.factor).toFixed(4),
        batchNo,
        expiry,
        mfgDate,
        locationId: location.id,
      });
    }
  });

  const report = importSummary(rows.length, issues);
  return { report, lines: report.rowsWithErrors === 0 ? lines : [] };
}
