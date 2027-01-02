import { HomeRoute } from './HomeRoute.js';
import { REFERENCE_KIND_CODES } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Navigate, useSearchParams, type RouteObject } from 'react-router';
import { RolesPage, SettingsPage, UserFormPage, UsersPage } from '../features/admin/index.js';
import { AuditLogPage } from './AuditLogPage.js';
import {
  GenericsPage,
  LabelsPage,
  ProductFormPage,
  ProductImportPage,
  ProductPage,
  ProductsPage,
  ReferencePage,
} from '../features/catalogue/index.js';
import { MarkupCapsPage, PriceReviewPage } from '../features/pricing/index.js';
import { AccountPage, LoginPage, useSession } from '../features/auth/index.js';
import {
  BatchesPage,
  BatchPage,
  BatchSalesPage,
  SaleTracePage,
  OpeningStockImportPage,
  OpeningStockPage,
  RecallFormPage,
  RecallPage,
  BatchCorrectionPage,
  RecallsPage,
  ExpiryCalendarPage,
  ExpiryPage,
  DisposalFormPage,
  DisposalPage,
  DisposalsPage,
  SlowStockPage,
  StockMovementsPage,
  StockValuationPage,
  StockAdjustmentFormPage,
  StockAdjustmentPage,
  StockAdjustmentsPage,
  StockCountFormPage,
  StockCountPage,
  StockCountsPage,
  StockTransferFormPage,
  StockTransferPage,
  StockTransfersPage,
} from '../features/inventory/index.js';
import {
  PayablesPage,
  SupplierAccountPage,
  SupplierInvoicePage,
  SupplierPaymentFormPage,
  SupplierPaymentPage,
  SupplierPaymentsPage,
} from '../features/payables/index.js';
import {
  GoodsReceiptFormPage,
  SupplierReturnFormPage,
  SupplierReturnPage,
  SupplierReturnsPage,
  GoodsReceiptPage,
  GoodsReceiptsPage,
  PurchaseOrderFormPage,
  PurchaseOrderPage,
  PurchaseOrderPrintPage,
  PurchaseHistoryPage,
  PurchaseSummaryPage,
  PurchaseOrdersPage,
} from '../features/purchasing/index.js';
import { CustomerFormPage, CustomerStatementPage, CustomersPage } from '../features/customers/index.js';
import { PatientFormPage, PatientsPage } from '../features/patients/index.js';
import {
  FacilitiesPage,
  FacilityFormPage,
  PrescriberFormPage,
  PrescribersPage,
} from '../features/prescribers/index.js';
import { PrescriptionFormPage, PrescriptionPage, PrescriptionsPage } from '../features/prescriptions/index.js';
import {
  ControlledRegisterPage,
  DispensingHistoryPage,
  PrescriptionRegisterPage,
} from '../features/registers/index.js';
import { PaymentMethodsPage } from '../features/finance/index.js';
import { ExpenseCategoriesPage, ExpenseFormPage, ExpensePage, ExpensesPage } from '../features/expenses/index.js';
import {
  CustomerPaymentFormPage,
  CustomerPaymentPage,
  CustomerPaymentReceiptPage,
  CustomerPaymentsPage,
  ReceivablesPage,
} from '../features/receivables/index.js';
import { ProfitAndLossPage } from '../features/pnl/index.js';
import { ExceptionsPage, ProfitabilityPage, SalesReportPage } from '../features/reports/index.js';
import { SystemStatusPage } from '../features/system/index.js';
import { TaxSettingsPage, TaxSummaryPage } from '../features/tax/index.js';
import {
  CounterPage,
  PaperSlipsPage,
  DayClosePage,
  DispensingLabelsPage,
  DispensingOrderPage,
  DispensingOrdersPage,
  PrepareOrderPage,
  ReceiptPage,
  SaleReturnsPage,
} from '../features/sales/index.js';
import { CashDrawersPage, MyShiftPage, ShiftPage, ShiftsPage } from '../features/shifts/index.js';
import { SupplierFormPage, SupplierImportPage, SupplierPage, SuppliersPage } from '../features/suppliers/index.js';
import { Guarded } from './Guarded.js';
import { productSections } from './productSections.js';
import { SessionGate } from './SessionGate.js';

/** Back to where the user was going, but only within the app. */
function safeNext(next: string | null): string {
  return next?.startsWith('/') && !next.startsWith('//') ? next : '/';
}

function LoginRoute() {
  const { t } = useTranslation();
  const session = useSession();
  const [params] = useSearchParams();
  if (session.isPending)
    return (
      <p role="status" className="m-0 p-8 text-center text-body text-text-muted">
        {t('common.loading')}
      </p>
    );
  if (session.data) return <Navigate to={safeNext(params.get('next'))} replace />;
  return <LoginPage />;
}

function NotFound() {
  const { t } = useTranslation();
  return <p role="alert">{t('common.notFound')}</p>;
}

const guarded = (path: string, element: React.ReactNode) => ({
  path: path.slice(1),
  element: <Guarded path={path}>{element}</Guarded>,
});

export const routes: RouteObject[] = [
  { path: '/login', element: <LoginRoute /> },
  {
    path: '/',
    element: <SessionGate />,
    children: [
      { index: true, element: <HomeRoute /> },
      {
        path: 'expiry',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/expiry">
                <ExpiryPage />
              </Guarded>
            ),
          },
          {
            path: 'calendar',
            element: (
              <Guarded path="/expiry/calendar">
                <ExpiryCalendarPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'products',
        children: [
          { index: true, element: <ProductsPage /> },
          {
            path: 'new',
            element: (
              <Guarded path="/products/new">
                <ProductFormPage />
              </Guarded>
            ),
          },
          {
            path: 'import',
            element: (
              <Guarded path="/products/import">
                <ProductImportPage />
              </Guarded>
            ),
          },
          { path: ':id', element: <ProductPage sections={productSections} /> },
          {
            path: ':id/edit',
            element: (
              <Guarded path="/products/:id/edit">
                <ProductFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id/labels',
            element: (
              <Guarded path="/products/:id/labels">
                <LabelsPage />
              </Guarded>
            ),
          },
        ],
      },
      guarded('/generics', <GenericsPage />),
      guarded('/markup-caps', <MarkupCapsPage />),
      guarded('/price-review', <PriceReviewPage />),
      guarded('/purchase-history', <PurchaseHistoryPage />),
      guarded('/purchase-summary', <PurchaseSummaryPage />),
      {
        path: 'suppliers',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/suppliers">
                <SuppliersPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/suppliers/new">
                <SupplierFormPage />
              </Guarded>
            ),
          },
          {
            path: 'import',
            element: (
              <Guarded path="/suppliers/import">
                <SupplierImportPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/suppliers/:id">
                <SupplierPage />
              </Guarded>
            ),
          },
          {
            path: ':id/edit',
            element: (
              <Guarded path="/suppliers/:id/edit">
                <SupplierFormPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'purchase-orders',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/purchase-orders">
                <PurchaseOrdersPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/purchase-orders/new">
                <PurchaseOrderFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/purchase-orders/:id">
                <PurchaseOrderPage />
              </Guarded>
            ),
          },
          {
            path: ':id/edit',
            element: (
              <Guarded path="/purchase-orders/:id/edit">
                <PurchaseOrderFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id/print',
            element: (
              <Guarded path="/purchase-orders/:id/print">
                <PurchaseOrderPrintPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'goods-receipts',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/goods-receipts">
                <GoodsReceiptsPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/goods-receipts/new">
                <GoodsReceiptFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/goods-receipts/:id">
                <GoodsReceiptPage />
              </Guarded>
            ),
          },
          {
            path: ':id/edit',
            element: (
              <Guarded path="/goods-receipts/:id/edit">
                <GoodsReceiptFormPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'counter',
        element: (
          <Guarded path="/counter">
            <CounterPage />
          </Guarded>
        ),
      },
      {
        path: 'late-entries',
        element: (
          <Guarded path="/late-entries">
            <CounterPage late />
          </Guarded>
        ),
      },
      {
        path: 'paper-slips',
        element: (
          <Guarded path="/paper-slips">
            <PaperSlipsPage />
          </Guarded>
        ),
      },
      {
        path: 'dispensing-orders',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/dispensing-orders">
                <DispensingOrdersPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/dispensing-orders/new">
                <PrepareOrderPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/dispensing-orders/:id">
                <DispensingOrderPage />
              </Guarded>
            ),
          },
          {
            path: ':id/labels',
            element: (
              <Guarded path="/dispensing-orders/:id/labels">
                <DispensingLabelsPage type="dispensing_order" />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'sale-returns',
        element: (
          <Guarded path="/sale-returns">
            <SaleReturnsPage />
          </Guarded>
        ),
      },
      {
        path: 'day-close',
        element: (
          <Guarded path="/day-close">
            <DayClosePage />
          </Guarded>
        ),
      },
      {
        path: 'sales/:id/receipt',
        element: (
          <Guarded path="/sales/:id/receipt">
            <ReceiptPage />
          </Guarded>
        ),
      },
      {
        path: 'sales/:id/trace',
        element: (
          <Guarded path="/sales/:id/trace">
            <SaleTracePage />
          </Guarded>
        ),
      },
      {
        path: 'sales/:id/labels',
        element: (
          <Guarded path="/sales/:id/labels">
            <DispensingLabelsPage type="sale" />
          </Guarded>
        ),
      },
      {
        path: 'shift',
        element: (
          <Guarded path="/shift">
            <MyShiftPage />
          </Guarded>
        ),
      },
      {
        path: 'shifts',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/shifts">
                <ShiftsPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/shifts/:id">
                <ShiftPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'cash-drawers',
        element: (
          <Guarded path="/cash-drawers">
            <CashDrawersPage />
          </Guarded>
        ),
      },
      {
        path: 'customers',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/customers">
                <CustomersPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/customers/new">
                <CustomerFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id/edit',
            element: (
              <Guarded path="/customers/:id/edit">
                <CustomerFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id/statement',
            element: (
              <Guarded path="/customers/:id/statement">
                <CustomerStatementPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'patients',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/patients">
                <PatientsPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/patients/new">
                <PatientFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id/edit',
            element: (
              <Guarded path="/patients/:id/edit">
                <PatientFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id/dispensing',
            element: (
              <Guarded path="/patients/:id/dispensing">
                <DispensingHistoryPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'controlled-register',
        element: (
          <Guarded path="/controlled-register">
            <ControlledRegisterPage />
          </Guarded>
        ),
      },
      {
        path: 'prescription-register',
        element: (
          <Guarded path="/prescription-register">
            <PrescriptionRegisterPage />
          </Guarded>
        ),
      },
      {
        path: 'prescriptions',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/prescriptions">
                <PrescriptionsPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/prescriptions/new">
                <PrescriptionFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/prescriptions/:id">
                <PrescriptionPage />
              </Guarded>
            ),
          },
          {
            path: ':id/edit',
            element: (
              <Guarded path="/prescriptions/:id/edit">
                <PrescriptionFormPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'prescribers',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/prescribers">
                <PrescribersPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/prescribers/new">
                <PrescriberFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id/edit',
            element: (
              <Guarded path="/prescribers/:id/edit">
                <PrescriberFormPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'facilities',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/facilities">
                <FacilitiesPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/facilities/new">
                <FacilityFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id/edit',
            element: (
              <Guarded path="/facilities/:id/edit">
                <FacilityFormPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'payment-methods',
        element: (
          <Guarded path="/payment-methods">
            <PaymentMethodsPage />
          </Guarded>
        ),
      },
      {
        path: 'expenses',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/expenses">
                <ExpensesPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/expenses/new">
                <ExpenseFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/expenses/:id">
                <ExpensePage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'receivables',
        element: (
          <Guarded path="/receivables">
            <ReceivablesPage />
          </Guarded>
        ),
      },
      {
        path: 'customer-payments',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/customer-payments">
                <CustomerPaymentsPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/customer-payments/new">
                <CustomerPaymentFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/customer-payments/:id">
                <CustomerPaymentPage />
              </Guarded>
            ),
          },
          {
            path: ':id/receipt',
            element: (
              <Guarded path="/customer-payments/:id/receipt">
                <CustomerPaymentReceiptPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'expense-categories',
        element: (
          <Guarded path="/expense-categories">
            <ExpenseCategoriesPage />
          </Guarded>
        ),
      },
      {
        path: 'payables',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/payables">
                <PayablesPage />
              </Guarded>
            ),
          },
          {
            path: 'suppliers/:id',
            element: (
              <Guarded path="/payables/suppliers/:id">
                <SupplierAccountPage />
              </Guarded>
            ),
          },
          {
            path: 'invoices/:id',
            element: (
              <Guarded path="/payables/invoices/:id">
                <SupplierInvoicePage />
              </Guarded>
            ),
          },
          {
            path: 'payments',
            element: (
              <Guarded path="/payables/payments">
                <SupplierPaymentsPage />
              </Guarded>
            ),
          },
          {
            path: 'payments/new',
            element: (
              <Guarded path="/payables/payments/new">
                <SupplierPaymentFormPage />
              </Guarded>
            ),
          },
          {
            path: 'payments/:id',
            element: (
              <Guarded path="/payables/payments/:id">
                <SupplierPaymentPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'opening-stock',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/opening-stock">
                <OpeningStockPage />
              </Guarded>
            ),
          },
          {
            path: 'import',
            element: (
              <Guarded path="/opening-stock/import">
                <OpeningStockImportPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'stock-transfers',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/stock-transfers">
                <StockTransfersPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/stock-transfers/new">
                <StockTransferFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/stock-transfers/:id">
                <StockTransferPage />
              </Guarded>
            ),
          },
          {
            path: ':id/edit',
            element: (
              <Guarded path="/stock-transfers/:id/edit">
                <StockTransferFormPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'batches',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/batches">
                <BatchesPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/batches/:id">
                <BatchPage />
              </Guarded>
            ),
          },
          {
            path: ':id/sales',
            element: (
              <Guarded path="/batches/:id/sales">
                <BatchSalesPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'stock-valuation',
        element: (
          <Guarded path="/stock-valuation">
            <StockValuationPage />
          </Guarded>
        ),
      },
      {
        path: 'disposals',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/disposals">
                <DisposalsPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/disposals/new">
                <DisposalFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/disposals/:id">
                <DisposalPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'supplier-returns',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/supplier-returns">
                <SupplierReturnsPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/supplier-returns/new">
                <SupplierReturnFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/supplier-returns/:id">
                <SupplierReturnPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'stock-adjustments',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/stock-adjustments">
                <StockAdjustmentsPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/stock-adjustments/new">
                <StockAdjustmentFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/stock-adjustments/:id">
                <StockAdjustmentPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'stock-counts',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/stock-counts">
                <StockCountsPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/stock-counts/new">
                <StockCountFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/stock-counts/:id">
                <StockCountPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'batch-corrections/:id',
        element: (
          <Guarded path="/batch-corrections/:id">
            <BatchCorrectionPage />
          </Guarded>
        ),
      },
      {
        path: 'recalls',
        children: [
          {
            index: true,
            element: (
              <Guarded path="/recalls">
                <RecallsPage />
              </Guarded>
            ),
          },
          {
            path: 'new',
            element: (
              <Guarded path="/recalls/new">
                <RecallFormPage />
              </Guarded>
            ),
          },
          {
            path: ':id',
            element: (
              <Guarded path="/recalls/:id">
                <RecallPage />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: 'reference',
        children: [
          { index: true, element: <Navigate to={REFERENCE_KIND_CODES[0]} replace /> },
          {
            path: ':kind',
            element: (
              <Guarded path="/reference">
                <ReferencePage />
              </Guarded>
            ),
          },
        ],
      },
      guarded('/users', <UsersPage />),
      guarded('/users/new', <UserFormPage key="new" />),
      guarded('/users/:id', <UserFormPage />),
      guarded('/roles', <RolesPage />),
      guarded('/settings', <SettingsPage />),
      guarded('/tax-settings', <TaxSettingsPage />),
      guarded('/tax-summary', <TaxSummaryPage />),
      guarded('/profit-and-loss', <ProfitAndLossPage />),
      guarded('/reports/sales', <SalesReportPage />),
      guarded('/reports/profitability', <ProfitabilityPage />),
      guarded('/stock-movements', <StockMovementsPage />),
      guarded('/slow-stock', <SlowStockPage />),
      guarded('/audit', <AuditLogPage />),
      guarded('/reports/exceptions', <ExceptionsPage />),
      guarded('/system-status', <SystemStatusPage />),
      guarded('/account', <AccountPage />),
      { path: '*', element: <NotFound /> },
    ],
  },
];
