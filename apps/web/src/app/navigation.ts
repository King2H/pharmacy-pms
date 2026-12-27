import type { PermissionCode } from '@pms/shared';

/**
 * Every page of the signed-in app, and who may open it: the one rule the sidebar and the route guards share.
 * A page without a permission is open to every signed-in user. The API checks the same permissions again;
 * this only keeps people away from pages they could not use.
 */
export interface PageRule {
  path: string;
  /** Key in the `nav` texts. */
  label:
    | 'home'
    | 'products'
    | 'generics'
    | 'reference'
    | 'markupCaps'
    | 'priceReview'
    | 'suppliers'
    | 'openingStock'
    | 'stockTransfers'
    | 'stockAdjustments'
    | 'stockCounts'
    | 'batches'
    | 'recalls'
    | 'nearExpiry'
    | 'expiryCalendar'
    | 'purchaseOrders'
    | 'goodsReceipts'
    | 'purchaseHistory'
    | 'purchaseSummary'
    | 'supplierReturns'
    | 'disposals'
    | 'stockValuation'
    | 'stockMovements'
    | 'slowStock'
    | 'payables'
    | 'supplierPayments'
    | 'expenses'
    | 'recordExpense'
    | 'expenseCategories'
    | 'receivables'
    | 'customerPayments'
    | 'takeCustomerPayment'
    | 'taxSettings'
    | 'profitAndLoss'
    | 'salesReport'
    | 'profitability'
    | 'exceptions'
    | 'taxSummary'
    | 'customers'
    | 'patients'
    | 'prescriptions'
    | 'prescriptionRegister'
    | 'controlledRegister'
    | 'prescribers'
    | 'facilities'
    | 'paymentMethods'
    | 'counter'
    | 'lateEntry'
    | 'dispensingOrders'
    | 'myShift'
    | 'saleReturns'
    | 'shifts'
    | 'cashDrawers'
    | 'dayClose'
    | 'users'
    | 'roles'
    | 'settings'
    | 'audit'
    | 'systemStatus'
    | 'account';
  /** The permission the page needs, or several of which any one will do. */
  permission?: PermissionCode | readonly PermissionCode[];
  /** false: a page reached from another (a form), not listed in the sidebar. */
  inMenu?: false;
}

/** Expiry reports: whoever acts on stock or reads its reports. */
const EXPIRY_READERS = ['reports.stock', 'reports.all', 'inventory.adjust', 'batches.block'] as const;
const STOCK_REPORT_READERS = ['reports.stock', 'reports.all', 'inventory.adjust'] as const;
/** Dispensing orders (#113): who prepares and pays them, and the pharmacists who verify them. */
const ORDER_READERS = ['pos.sell', 'rx.dispense', 'rx.controlled'] as const;
/** Shift reports: a cashier their own, whoever closes the day or reads all reports every shift. */
const SHIFT_READERS = ['shift.own', 'day.close', 'reports.all', 'reports.own_shift'] as const;
/** Credit customers: finance keeps them, the counter looks them up, report readers read them. */
const CUSTOMER_READERS = ['finance.manage', 'pos.sell', 'reports.all'] as const;
/** Patient records, prescribers and facilities: an auditor reads them, the counter's clinical staff also keep them. */
const PATIENT_READERS = ['patients.view', 'patients.manage'] as const;
const TRACE_READERS = ['batches.block', 'inventory.adjust', 'reports.stock', 'reports.all'] as const;
/** The registers (#114): pharmacists of controlled medicines and whoever reads every report; dispensers the Rx one. */
const CONTROLLED_REGISTER_READERS = ['rx.controlled', 'reports.all'] as const;
const RX_REGISTER_READERS = ['rx.dispense', 'rx.controlled', 'reports.all'] as const;
/** Stock counts: who counts and reviews them, stock report readers, and the pharmacist who signs off controlled lines. */
const COUNT_READERS = ['inventory.adjust', 'inventory.adjust_approve', 'reports.stock', 'rx.controlled'] as const;
/** Disposal documents: who disposes of stock, and who reads stock reports. */
const DISPOSAL_READERS = ['inventory.dispose', 'reports.stock', 'reports.all'] as const;
/** Returns to suppliers: buyers, finance (they raise credit notes), and who reads stock reports. */
const RETURN_READERS = ['purchasing.manage', 'finance.manage', 'reports.stock', 'reports.all'] as const;

export const PAGES: readonly PageRule[] = [
  { path: '/', label: 'home' },
  { path: '/products', label: 'products' },
  { path: '/products/new', label: 'products', permission: 'catalog.manage', inMenu: false },
  { path: '/products/import', label: 'products', permission: 'catalog.manage', inMenu: false },
  { path: '/products/:id/edit', label: 'products', permission: 'catalog.manage', inMenu: false },
  { path: '/products/:id/labels', label: 'products', permission: 'catalog.manage', inMenu: false },
  { path: '/generics', label: 'generics', permission: 'catalog.manage' },
  { path: '/reference', label: 'reference', permission: 'catalog.manage' },
  { path: '/markup-caps', label: 'markupCaps', permission: 'prices.change' },
  { path: '/price-review', label: 'priceReview', permission: 'prices.change' },
  { path: '/suppliers', label: 'suppliers', permission: ['purchasing.manage', 'finance.manage'] },
  { path: '/suppliers/new', label: 'suppliers', permission: 'purchasing.manage', inMenu: false },
  { path: '/suppliers/import', label: 'suppliers', permission: 'purchasing.manage', inMenu: false },
  { path: '/suppliers/:id', label: 'suppliers', permission: ['purchasing.manage', 'finance.manage'], inMenu: false },
  { path: '/suppliers/:id/edit', label: 'suppliers', permission: 'purchasing.manage', inMenu: false },
  { path: '/purchase-orders', label: 'purchaseOrders', permission: ['purchasing.manage', 'finance.manage'] },
  { path: '/purchase-orders/new', label: 'purchaseOrders', permission: 'purchasing.manage', inMenu: false },
  {
    path: '/purchase-orders/:id',
    label: 'purchaseOrders',
    permission: ['purchasing.manage', 'finance.manage'],
    inMenu: false,
  },
  { path: '/purchase-orders/:id/edit', label: 'purchaseOrders', permission: 'purchasing.manage', inMenu: false },
  {
    path: '/purchase-orders/:id/print',
    label: 'purchaseOrders',
    permission: ['purchasing.manage', 'finance.manage'],
    inMenu: false,
  },
  { path: '/goods-receipts', label: 'goodsReceipts', permission: ['purchasing.manage', 'finance.manage'] },
  { path: '/goods-receipts/new', label: 'goodsReceipts', permission: 'purchasing.manage', inMenu: false },
  {
    path: '/goods-receipts/:id',
    label: 'goodsReceipts',
    permission: ['purchasing.manage', 'finance.manage'],
    inMenu: false,
  },
  { path: '/goods-receipts/:id/edit', label: 'goodsReceipts', permission: 'purchasing.manage', inMenu: false },
  {
    path: '/purchase-history',
    label: 'purchaseHistory',
    permission: ['purchasing.manage', 'finance.manage', 'costs.view'],
  },
  {
    path: '/purchase-summary',
    label: 'purchaseSummary',
    permission: ['purchasing.manage', 'finance.manage', 'costs.view'],
  },
  { path: '/supplier-returns', label: 'supplierReturns', permission: RETURN_READERS },
  { path: '/supplier-returns/new', label: 'supplierReturns', permission: 'purchasing.manage', inMenu: false },
  { path: '/supplier-returns/:id', label: 'supplierReturns', permission: RETURN_READERS, inMenu: false },
  { path: '/payables', label: 'payables', permission: ['finance.manage', 'reports.all'] },
  {
    path: '/payables/suppliers/:id',
    label: 'payables',
    permission: ['finance.manage', 'reports.all'],
    inMenu: false,
  },
  {
    path: '/payables/invoices/:id',
    label: 'payables',
    permission: ['finance.manage', 'reports.all'],
    inMenu: false,
  },
  { path: '/payables/payments', label: 'supplierPayments', permission: ['finance.manage', 'reports.all'] },
  { path: '/payables/payments/new', label: 'supplierPayments', permission: 'finance.manage', inMenu: false },
  {
    path: '/payables/payments/:id',
    label: 'supplierPayments',
    permission: ['finance.manage', 'reports.all'],
    inMenu: false,
  },
  { path: '/expenses', label: 'expenses', permission: ['finance.manage', 'reports.all'] },
  { path: '/expenses/new', label: 'recordExpense', permission: ['finance.manage', 'expenses.record'] },
  {
    path: '/expenses/:id',
    label: 'expenses',
    permission: ['finance.manage', 'reports.all', 'expenses.record'],
    inMenu: false,
  },
  { path: '/expense-categories', label: 'expenseCategories', permission: 'finance.manage', inMenu: false },
  { path: '/receivables', label: 'receivables', permission: ['finance.manage', 'reports.all'] },
  { path: '/customer-payments', label: 'customerPayments', permission: ['finance.manage', 'reports.all'] },
  { path: '/customer-payments/new', label: 'takeCustomerPayment', permission: ['finance.manage', 'pos.sell'] },
  {
    path: '/customer-payments/:id',
    label: 'customerPayments',
    permission: ['finance.manage', 'reports.all', 'pos.sell'],
    inMenu: false,
  },
  {
    path: '/customer-payments/:id/receipt',
    label: 'customerPayments',
    permission: ['finance.manage', 'reports.all', 'pos.sell'],
    inMenu: false,
  },
  { path: '/profit-and-loss', label: 'profitAndLoss', permission: ['finance.manage', 'reports.all'] },
  { path: '/reports/profitability', label: 'profitability', permission: 'costs.view' },
  { path: '/tax-settings', label: 'taxSettings', permission: ['settings.manage', 'finance.manage', 'reports.all'] },
  { path: '/tax-summary', label: 'taxSummary', permission: ['finance.manage', 'reports.all'] },
  { path: '/counter', label: 'counter', permission: 'pos.sell' },
  // Paper sales entered after the server was down (#164), and the blank slips printed ahead for it.
  { path: '/late-entries', label: 'lateEntry', permission: 'sales.late_entry' },
  { path: '/paper-slips', label: 'lateEntry', permission: ['pos.sell', 'sales.late_entry'], inMenu: false },
  { path: '/dispensing-orders', label: 'dispensingOrders', permission: ORDER_READERS },
  { path: '/dispensing-orders/new', label: 'dispensingOrders', permission: 'pos.sell', inMenu: false },
  { path: '/dispensing-orders/:id', label: 'dispensingOrders', permission: ORDER_READERS, inMenu: false },
  { path: '/dispensing-orders/:id/labels', label: 'dispensingOrders', permission: ORDER_READERS, inMenu: false },
  {
    path: '/sales/:id/receipt',
    label: 'counter',
    permission: ['pos.sell', 'pos.void', 'pos.return', 'reports.all'],
    inMenu: false,
  },
  // Batch trace both ways (#140): one rule for both directions, as the API has.
  { path: '/sales/:id/trace', label: 'batches', permission: TRACE_READERS, inMenu: false },
  { path: '/sales/:id/labels', label: 'counter', permission: ORDER_READERS, inMenu: false },
  { path: '/sale-returns', label: 'saleReturns', permission: ['pos.void', 'pos.return'] },
  { path: '/shift', label: 'myShift', permission: 'shift.own' },
  { path: '/shifts', label: 'shifts', permission: SHIFT_READERS },
  { path: '/shifts/:id', label: 'shifts', permission: SHIFT_READERS, inMenu: false },
  { path: '/cash-drawers', label: 'cashDrawers', permission: 'day.close' },
  { path: '/day-close', label: 'dayClose', permission: ['day.close', 'finance.manage', 'reports.all'] },
  { path: '/reports/sales', label: 'salesReport', permission: ['reports.all', 'finance.manage', 'pos.sell'] },
  { path: '/customers', label: 'customers', permission: CUSTOMER_READERS },
  { path: '/customers/new', label: 'customers', permission: 'finance.manage', inMenu: false },
  { path: '/customers/:id/edit', label: 'customers', permission: 'finance.manage', inMenu: false },
  {
    path: '/customers/:id/statement',
    label: 'customers',
    permission: ['finance.manage', 'reports.all'],
    inMenu: false,
  },
  { path: '/patients', label: 'patients', permission: PATIENT_READERS },
  { path: '/patients/new', label: 'patients', permission: 'patients.manage', inMenu: false },
  { path: '/patients/:id/edit', label: 'patients', permission: 'patients.manage', inMenu: false },
  { path: '/patients/:id/dispensing', label: 'patients', permission: PATIENT_READERS, inMenu: false },
  { path: '/prescriptions', label: 'prescriptions', permission: PATIENT_READERS },
  { path: '/prescriptions/new', label: 'prescriptions', permission: 'patients.manage', inMenu: false },
  { path: '/prescriptions/:id', label: 'prescriptions', permission: PATIENT_READERS, inMenu: false },
  { path: '/prescriptions/:id/edit', label: 'prescriptions', permission: 'patients.manage', inMenu: false },
  { path: '/prescription-register', label: 'prescriptionRegister', permission: RX_REGISTER_READERS },
  { path: '/controlled-register', label: 'controlledRegister', permission: CONTROLLED_REGISTER_READERS },
  { path: '/prescribers', label: 'prescribers', permission: PATIENT_READERS },
  { path: '/prescribers/new', label: 'prescribers', permission: 'patients.manage', inMenu: false },
  { path: '/prescribers/:id/edit', label: 'prescribers', permission: 'patients.manage', inMenu: false },
  { path: '/facilities', label: 'facilities', permission: PATIENT_READERS },
  { path: '/facilities/new', label: 'facilities', permission: 'patients.manage', inMenu: false },
  { path: '/facilities/:id/edit', label: 'facilities', permission: 'patients.manage', inMenu: false },
  { path: '/payment-methods', label: 'paymentMethods', permission: ['finance.manage', 'reports.all'] },
  { path: '/opening-stock', label: 'openingStock', permission: ['inventory.adjust', 'reports.stock'] },
  { path: '/opening-stock/import', label: 'openingStock', permission: 'inventory.adjust', inMenu: false },
  { path: '/stock-transfers', label: 'stockTransfers', permission: ['inventory.adjust', 'reports.stock'] },
  { path: '/stock-transfers/new', label: 'stockTransfers', permission: 'inventory.adjust', inMenu: false },
  {
    path: '/stock-transfers/:id',
    label: 'stockTransfers',
    permission: ['inventory.adjust', 'reports.stock'],
    inMenu: false,
  },
  { path: '/stock-transfers/:id/edit', label: 'stockTransfers', permission: 'inventory.adjust', inMenu: false },
  {
    path: '/stock-adjustments',
    label: 'stockAdjustments',
    permission: ['inventory.adjust', 'inventory.adjust_approve', 'reports.stock'],
  },
  { path: '/stock-adjustments/new', label: 'stockAdjustments', permission: 'inventory.adjust', inMenu: false },
  {
    path: '/stock-adjustments/:id',
    label: 'stockAdjustments',
    permission: ['inventory.adjust', 'inventory.adjust_approve', 'reports.stock'],
    inMenu: false,
  },
  { path: '/stock-counts', label: 'stockCounts', permission: COUNT_READERS },
  { path: '/stock-counts/new', label: 'stockCounts', permission: 'inventory.adjust', inMenu: false },
  { path: '/stock-counts/:id', label: 'stockCounts', permission: COUNT_READERS, inMenu: false },
  { path: '/batches', label: 'batches', permission: ['batches.block', 'inventory.adjust', 'reports.stock'] },
  {
    path: '/batches/:id',
    label: 'batches',
    permission: ['batches.block', 'inventory.adjust', 'reports.stock'],
    inMenu: false,
  },
  { path: '/batches/:id/sales', label: 'batches', permission: TRACE_READERS, inMenu: false },
  { path: '/recalls', label: 'recalls', permission: ['batches.block', 'inventory.adjust', 'reports.stock'] },
  { path: '/recalls/new', label: 'recalls', permission: 'batches.block', inMenu: false },
  {
    path: '/batch-corrections/:id',
    label: 'batches',
    permission: ['batches.correct', 'batches.block', 'inventory.adjust', 'reports.stock'],
    inMenu: false,
  },
  {
    path: '/recalls/:id',
    label: 'recalls',
    permission: ['batches.block', 'inventory.adjust', 'reports.stock'],
    inMenu: false,
  },
  { path: '/expiry', label: 'nearExpiry', permission: EXPIRY_READERS },
  { path: '/expiry/calendar', label: 'expiryCalendar', permission: EXPIRY_READERS },
  { path: '/disposals', label: 'disposals', permission: DISPOSAL_READERS },
  { path: '/disposals/new', label: 'disposals', permission: 'inventory.dispose', inMenu: false },
  { path: '/disposals/:id', label: 'disposals', permission: DISPOSAL_READERS, inMenu: false },
  { path: '/stock-valuation', label: 'stockValuation', permission: 'costs.view' },
  { path: '/stock-movements', label: 'stockMovements', permission: STOCK_REPORT_READERS },
  { path: '/slow-stock', label: 'slowStock', permission: STOCK_REPORT_READERS },
  { path: '/users', label: 'users', permission: 'users.manage' },
  { path: '/users/new', label: 'users', permission: 'users.manage', inMenu: false },
  { path: '/users/:id', label: 'users', permission: 'users.manage', inMenu: false },
  { path: '/roles', label: 'roles', permission: 'roles.manage' },
  { path: '/settings', label: 'settings', permission: 'settings.manage' },
  { path: '/audit', label: 'audit', permission: 'audit.view' },
  { path: '/system-status', label: 'systemStatus', permission: 'backups.manage' },
  { path: '/account', label: 'account', inMenu: false },
  { path: '/reports/exceptions', label: 'exceptions', permission: 'audit.view' },
];

export function canOpen(page: PageRule, permissions: readonly string[]): boolean {
  if (page.permission === undefined) return true;
  const accepted: readonly string[] = typeof page.permission === 'string' ? [page.permission] : page.permission;
  return accepted.some((code) => permissions.includes(code));
}

type MenuLabel = Exclude<PageRule['label'], 'home'>;

/**
 * The sidebar's sections, in order, and the pages each holds (by label, in order). Home stands above them. Every
 * page listed in the sidebar belongs to exactly one section (a test checks).
 */
export const SECTIONS = [
  {
    id: 'sales',
    labels: [
      'counter',
      'lateEntry',
      'dispensingOrders',
      'saleReturns',
      'myShift',
      'recordExpense',
      'takeCustomerPayment',
      'shifts',
      'dayClose',
      'salesReport',
      'cashDrawers',
    ],
  },
  {
    id: 'clinical',
    labels: ['prescriptions', 'patients', 'prescribers', 'facilities', 'prescriptionRegister', 'controlledRegister'],
  },
  { id: 'catalogue', labels: ['products', 'generics', 'reference', 'markupCaps', 'priceReview'] },
  {
    id: 'purchasing',
    labels: ['suppliers', 'purchaseOrders', 'goodsReceipts', 'supplierReturns', 'purchaseHistory', 'purchaseSummary'],
  },
  {
    id: 'inventory',
    labels: [
      'openingStock',
      'stockTransfers',
      'stockAdjustments',
      'stockCounts',
      'batches',
      'recalls',
      'nearExpiry',
      'expiryCalendar',
      'disposals',
      'stockValuation',
      'stockMovements',
      'slowStock',
    ],
  },
  {
    id: 'finance',
    labels: [
      'payables',
      'supplierPayments',
      'expenses',
      'receivables',
      'customerPayments',
      'customers',
      'paymentMethods',
      'profitAndLoss',
      'profitability',
      'taxSummary',
      'taxSettings',
    ],
  },
  { id: 'admin', labels: ['users', 'roles', 'settings', 'audit', 'exceptions', 'systemStatus'] },
] as const satisfies readonly { id: string; labels: readonly MenuLabel[] }[];

export type SectionId = (typeof SECTIONS)[number]['id'];

export interface MenuSection {
  id: SectionId;
  pages: PageRule[];
}

/** The sidebar for these permissions: the pages above the sections, then each section with a page to open. */
export function menu(permissions: readonly string[]): { top: PageRule[]; sections: MenuSection[] } {
  const pages = visiblePages(permissions);
  const listed = new Set<string>(SECTIONS.flatMap((section) => section.labels));
  return {
    top: pages.filter((page) => !listed.has(page.label)),
    sections: SECTIONS.map((section) => ({
      id: section.id,
      pages: section.labels.flatMap((label) => pages.filter((page) => page.label === label)),
    })).filter((section) => section.pages.length > 0),
  };
}

/** The section of the page at this address (a page of a section, or a page under one), if any. */
export function sectionAt(pathname: string, sections: readonly MenuSection[]): SectionId | undefined {
  return sections.find((section) =>
    section.pages.some((page) => pathname === page.path || pathname.startsWith(`${page.path}/`)),
  )?.id;
}

/** The pages to show in the sidebar, in order. */
export function visiblePages(permissions: readonly string[]): PageRule[] {
  return PAGES.filter((page) => page.inMenu !== false && canOpen(page, permissions));
}

export function pageAt(path: string): PageRule {
  const page = PAGES.find((p) => p.path === path);
  if (!page) throw new Error(`No page rule for ${path}`);
  return page;
}
