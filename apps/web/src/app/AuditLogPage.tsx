import { useSignedIn } from '../features/auth/index.js';
import { AuditPage, type RecordLink } from '../features/admin/index.js';
import { canOpen, PAGES } from './navigation.js';

/** The page of each kind of record an audit event can be about (`:id` is the record's id). */
const RECORD_PAGES: Readonly<Record<string, string>> = {
  product: '/products/:id',
  supplier: '/suppliers/:id',
  purchase_order: '/purchase-orders/:id',
  goods_receipt: '/goods-receipts/:id',
  stock_transfer: '/stock-transfers/:id',
  stock_adjustment: '/stock-adjustments/:id',
  stock_count: '/stock-counts/:id',
  batch: '/batches/:id',
  batch_recall: '/recalls/:id',
  supplier_invoice: '/payables/invoices/:id',
  supplier_payment: '/payables/payments/:id',
  generic: '/generics',
  reference: '/reference',
  role: '/roles',
  user: '/users',
  setting: '/settings',
  opening_stock: '/opening-stock',
  patient: '/patients/:id/edit',
  health_facility: '/facilities/:id/edit',
  prescriber: '/prescribers/:id/edit',
  prescription: '/prescriptions/:id',
  dispensing_order: '/dispensing-orders/:id',
};

/** The audit log, linking each record to its page where this user may open it (the app knows the pages). */
export function AuditLogPage() {
  const { permissions } = useSignedIn();
  const recordLink: RecordLink = (entityType, entityId) => {
    const pattern = RECORD_PAGES[entityType];
    const page = pattern ? PAGES.find((p) => p.path === pattern) : undefined;
    return page && canOpen(page, permissions) ? pattern!.replace(':id', encodeURIComponent(entityId)) : null;
  };
  return <AuditPage recordLink={recordLink} canListUsers={permissions.includes('users.manage')} />;
}
