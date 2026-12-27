/**
 * Audit actions (#20, FR-AUD-1): what an audit event records. An action is part of stored data, so it is
 * never renamed or reused; add new ones here. `entity` names what `entity_id` refers to.
 */
export const AUDIT_ACTIONS = {
  'installation.set_up': { entity: 'organization', description: 'The installation was set up' },
  'auth.login': { entity: 'user', description: 'Signed in' },
  'auth.login_failed': {
    entity: 'user',
    description: 'A sign-in was refused (wrong credentials, unknown or inactive user, or locked account)',
  },
  'auth.switch': { entity: 'user', description: 'The terminal was handed over or unlocked with a PIN' },
  'auth.switch_failed': { entity: 'user', description: 'A PIN switch or unlock was refused' },
  'auth.logout': { entity: 'user', description: 'Signed out' },
  'auth.password_changed': { entity: 'user', description: 'Changed their own password' },
  'auth.pin_set': { entity: 'user', description: 'Set their own PIN' },
  'auth.password_check_failed': {
    entity: 'user',
    description: 'A wrong password when confirming a change of password or PIN',
  },
  'auth.two_step_failed': {
    entity: 'user',
    description: 'A wrong or reused two-step code or recovery code at sign-in or when changing two-step sign-in',
  },
  'auth.two_step_set_up': { entity: 'user', description: 'Set up two-step sign-in with an authenticator app' },
  'auth.two_step_turned_off': { entity: 'user', description: 'Turned off their own two-step sign-in' },
  'auth.recovery_code_used': { entity: 'user', description: 'Signed in with a one-time recovery code' },
  'auth.recovery_codes_renewed': { entity: 'user', description: 'Replaced their recovery codes with new ones' },
  'user.created': { entity: 'user', description: 'A user was created' },
  'user.updated': { entity: 'user', description: "A user's details, roles, branches or activation changed" },
  'user.password_reset': { entity: 'user', description: "A user's password was reset" },
  'user.two_step_reset': {
    entity: 'user',
    description: "A user's two-step sign-in was reset: they set it up again at the next sign-in",
  },
  'user.break_glass': {
    entity: 'user',
    description: "Break-glass at the server console: an administrator's password and two-step sign-in were reset",
  },
  'role.created': { entity: 'role', description: 'A role was created' },
  'role.updated': {
    entity: 'role',
    description: "A role's names, permissions, adjustment limit or activation changed",
  },
  'setting.changed': { entity: 'setting', description: 'A setting was given a value' },
  'setting.cleared': { entity: 'setting', description: 'A setting value was removed' },
  'approval.granted': { entity: 'user', description: 'A second user approved an action' },
  'approval.failed': { entity: 'user', description: 'A second-user approval was refused' },
  'product_unit.created': { entity: 'product_unit', description: 'A unit was added to a product' },
  'product_unit.updated': {
    entity: 'product_unit',
    description: "A product unit's names, sale or purchase flags or activation changed",
  },
  'barcode.added': { entity: 'product_unit', description: 'A barcode was added to a product unit' },
  'price.set': { entity: 'product_unit', description: 'A selling price was set for a product unit' },
  'price.reviewed': { entity: 'product', description: 'Selling prices were kept after a cost change was reviewed' },
  'price.cancelled': { entity: 'product_unit', description: 'A selling price not yet in force was cancelled' },
  'markup_cap.changed': { entity: 'reference', description: "A category's maximum markup was set or removed" },
  'stock_level.changed': { entity: 'product', description: "A product's minimum stock or reorder level changed" },
  'barcode.removed': { entity: 'product_unit', description: 'A barcode was removed from a product unit' },
  'reference.created': {
    entity: 'reference',
    description: 'A catalogue reference entry (dosage form, route, category, …) was added',
  },
  'generic.created': { entity: 'generic', description: 'A generic (INN) was added' },
  'generic.updated': { entity: 'generic', description: "A generic's name, ATC code, notes or activation changed" },
  'product.created': { entity: 'product', description: 'A product was added' },
  'product.updated': { entity: 'product', description: "A product's attributes or activation changed" },
  'product.imported': {
    entity: 'product',
    description: 'Products were imported from a file, with any new generics and manufacturers',
  },
  'reference.updated': {
    entity: 'reference',
    description: "A catalogue reference entry's names or activation changed",
  },
  'supplier.created': { entity: 'supplier', description: 'A supplier was added' },
  'supplier.updated': {
    entity: 'supplier',
    description: "A supplier's details, TIN, payment terms or activation changed",
  },
  'supplier.imported': { entity: 'supplier', description: 'Suppliers were imported from a file' },
  'purchase_order.created': { entity: 'purchase_order', description: 'A purchase order was started as a draft' },
  'purchase_order.updated': {
    entity: 'purchase_order',
    description: "A draft purchase order's supplier, dates or lines changed",
  },
  'purchase_order.sent': {
    entity: 'purchase_order',
    description: 'A purchase order was sent to its supplier: it no longer changes',
  },
  'purchase_order.cancelled': {
    entity: 'purchase_order',
    description: 'A purchase order was cancelled, with a reason',
  },
  'purchase_order.closed': {
    entity: 'purchase_order',
    description: 'A partly received purchase order was closed: the rest will not come',
  },
  'purchase_order.received': {
    entity: 'purchase_order',
    description: 'A goods receipt was posted against a purchase order: it is partly received or, in full, closed',
  },
  'goods_receipt.created': { entity: 'goods_receipt', description: 'A goods receipt was started as a draft' },
  'goods_receipt.updated': {
    entity: 'goods_receipt',
    description: "A draft goods receipt's invoice, order or lines changed",
  },
  'goods_receipt.posted': {
    entity: 'goods_receipt',
    description: 'A goods receipt was posted: lots and stock movements created; warnings confirmed are listed',
  },
  'goods_receipt.cancelled': {
    entity: 'goods_receipt',
    description: 'A draft goods receipt was cancelled, with a reason',
  },
  'stock_transfer.created': { entity: 'stock_transfer', description: 'A stock transfer was started as a draft' },
  'stock_transfer.updated': {
    entity: 'stock_transfer',
    description: "A draft stock transfer's locations or lines changed",
  },
  'stock_transfer.posted': {
    entity: 'stock_transfer',
    description: 'A stock transfer was posted: its lots moved from one location to the other',
  },
  'stock_transfer.cancelled': {
    entity: 'stock_transfer',
    description: 'A draft stock transfer was cancelled, with a reason',
  },
  'stock_adjustment.posted': {
    entity: 'stock_adjustment',
    description: 'Stock was adjusted, with a reason code (and an approval above the limit)',
  },
  'stock_count.created': { entity: 'stock_count', description: 'A stock count was started for a scope' },
  'stock_count.counted': { entity: 'stock_count', description: 'Lots were counted (the last count of a lot stands)' },
  'stock_count.submitted': { entity: 'stock_count', description: 'Counting was finished and sent for review' },
  'stock_count.reopened': { entity: 'stock_count', description: 'A count was sent back for a recount, with a reason' },
  'stock_count.posted': {
    entity: 'stock_count',
    description: 'A reviewed count was posted: its variances moved stock at lot cost',
  },
  'stock_count.controlled_signed_off': {
    entity: 'stock_count',
    description: 'A pharmacist signed off the controlled medicines of a count, explaining any difference',
  },
  'stock_count.cancelled': { entity: 'stock_count', description: 'An unfinished count was cancelled, with a reason' },
  'batch.blocked': { entity: 'batch', description: 'A batch was blocked, with a reason: it can no longer be sold' },
  'batch.unblocked': { entity: 'batch', description: 'A blocked batch was released, with a reason' },
  'batch.patients_viewed': {
    entity: 'batch',
    description: 'The sales of a batch were read with the patients they were dispensed to named',
  },
  'batch.recalled': {
    entity: 'batch_recall',
    description: "A recall recalled a product's batches and moved the branch's stock of them to Quarantine",
  },
  'batch.corrected': {
    entity: 'batch_correction',
    description:
      "A lot's mistyped batch number or expiry was corrected: what was left of it moved to the corrected batch",
  },
  'expiry.quarantined': {
    entity: 'expiry_quarantine',
    description: "The daily expiry run moved the branch's expired stock to Quarantine",
  },
  'alert.acknowledged': { entity: 'alert', description: 'An alert was acknowledged' },
  'stock.fefo_override': {
    entity: 'lot',
    description: 'Stock was taken from another sellable lot than FEFO picks, with a reason (G5)',
  },
  'payment_method.created': { entity: 'payment_method', description: 'A payment method was added' },
  'payment_method.updated': { entity: 'payment_method', description: 'A payment method was changed or switched off' },
  'customer.created': { entity: 'customer', description: 'A credit customer was added' },
  'customer.updated': { entity: 'customer', description: 'A credit customer was changed or deactivated' },
  'patient.created': { entity: 'patient', description: 'A patient was registered' },
  'patient.updated': { entity: 'patient', description: 'A patient record was changed or deactivated' },
  'patient.allergy_added': { entity: 'patient', description: 'An allergy entry was recorded for a patient (#160)' },
  'patient.allergy_removed': {
    entity: 'patient',
    description: "An allergy entry made in error was removed from a patient's record, with a reason",
  },
  'patient.allergy_status_confirmed': {
    entity: 'patient',
    description: 'A patient was confirmed to have no known allergies',
  },
  'facility.created': { entity: 'health_facility', description: 'A health facility was added' },
  'facility.updated': { entity: 'health_facility', description: 'A health facility was changed or deactivated' },
  'prescriber.created': { entity: 'prescriber', description: 'A prescriber was added' },
  'prescriber.updated': { entity: 'prescriber', description: 'A prescriber was changed or deactivated' },
  'prescription.created': { entity: 'prescription', description: 'A prescription was entered' },
  'prescription.updated': {
    entity: 'prescription',
    description: 'A prescription was corrected before anything was dispensed',
  },
  'prescription.cancelled': {
    entity: 'prescription',
    description: 'A prescription, or what was left of it, was cancelled',
  },
  'prescription.attachment_added': {
    entity: 'prescription',
    description: 'A photo or scan was attached to a prescription',
  },
  'patient.viewed': { entity: 'patient', description: "A patient's record was opened (#117)" },
  'patient.searched': {
    entity: 'patient',
    description: 'Patients were listed or searched; the search text is not kept, only what was asked for',
  },
  'patient.history_viewed': { entity: 'patient', description: "A patient's dispensing history was read" },
  'patient.prescriptions_viewed': { entity: 'patient', description: "A patient's prescriptions were listed" },
  'prescription.viewed': { entity: 'prescription', description: 'A prescription was opened' },
  'prescription.searched': {
    entity: 'prescription',
    description: 'Prescriptions were listed or searched; the search text is not kept',
  },
  'prescription.attachment_viewed': {
    entity: 'prescription',
    description: "A prescription's photo or scan was opened",
  },
  'prescription.register_viewed': {
    entity: 'register',
    description: 'The prescription or controlled drug register was read with the patients named in it',
  },
  'cash_drawer.created': { entity: 'cash_drawer', description: 'A cash drawer was added' },
  'cash_drawer.updated': { entity: 'cash_drawer', description: 'A cash drawer was renamed or switched off' },
  'shift.opened': { entity: 'shift', description: 'A shift was opened with its float' },
  'shift.paid_in': { entity: 'shift', description: "Cash was paid into a shift's drawer" },
  'shift.paid_out': { entity: 'shift', description: "Cash was paid out of a shift's drawer" },
  'shift.closed': { entity: 'shift', description: 'A shift was closed with its cash count' },
  'sale.completed': { entity: 'sale', description: 'A sale was completed and paid' },
  'sale.voided': { entity: 'sale', description: 'A sale was voided in its shift: stock and payments reversed' },
  'sale.returned': { entity: 'sale_return', description: 'Part or all of a sale was returned and refunded' },
  'day.closed': { entity: 'day_close', description: 'A business day was closed and locked' },
  'sale.held_discarded': { entity: 'held_sale', description: 'A held sale was removed without being recalled' },
  'dispensing_order.prepared': {
    entity: 'dispensing_order',
    description: 'A dispensing order was prepared, to be verified and paid at the cash desk',
  },
  'dispensing_order.verified': {
    entity: 'dispensing_order',
    description: 'A pharmacist verified a dispensing order',
  },
  'dispensing_order.cancelled': {
    entity: 'dispensing_order',
    description: 'A dispensing order was cancelled before it was paid, with a reason',
  },
  'sale.receipt_reprinted': { entity: 'sale', description: "A sale's receipt was printed again, marked COPY" },
  'sale.labels_reprinted': {
    entity: 'sale',
    description: 'Dispensing labels of a sale were printed again',
  },
  'dispensing_order.labels_reprinted': {
    entity: 'dispensing_order',
    description: 'Dispensing labels of a dispensing order were printed again',
  },
  'disposal.posted': { entity: 'disposal', description: 'Stock in Quarantine was disposed of, with witnesses' },
  'supplier_return.posted': {
    entity: 'supplier_return',
    description: 'Stock in Quarantine was returned to its supplier',
  },
  'supplier_invoice.recorded': {
    entity: 'supplier_invoice',
    description: 'A supplier invoice became payable when its goods receipt was posted',
  },
  'supplier_payment.posted': {
    entity: 'supplier_payment',
    description: 'A payment to a supplier settled invoices; withholding, if any, is listed',
  },
  'supplier_payment.voided': {
    entity: 'supplier_payment',
    description: 'A supplier payment was voided, with a reason: the invoices it settled are open again',
  },
  'supplier_credit_note.posted': {
    entity: 'supplier_credit_note',
    description: 'A supplier credit note lowered an invoice',
  },
  'supplier_credit_note.voided': {
    entity: 'supplier_credit_note',
    description: 'A supplier credit note was voided, with a reason',
  },
  'customer_payment.received': {
    entity: 'customer_payment',
    description: 'A credit customer paid back, with its method, reference and allocation to sales',
  },
  'customer_payment.allocated': {
    entity: 'customer_payment',
    description: 'What a payment kept on account was allocated to sales',
  },
  'customer_payment.voided': {
    entity: 'customer_payment',
    description: 'A customer payment was voided, with a reason; drawer cash came out if its shift was still open',
  },
  'expense.recorded': { entity: 'expense', description: 'An expense was recorded, with how it was paid' },
  'expense.voided': {
    entity: 'expense',
    description: 'An expense was voided, with a reason; drawer cash came back if its shift was still open',
  },
  'expense.attachment_added': { entity: 'expense', description: 'A receipt photo or scan was attached to an expense' },
  'expense_category.created': { entity: 'expense_category', description: 'An expense category was added' },
  'expense_category.updated': {
    entity: 'expense_category',
    description: 'An expense category was changed or switched off',
  },
  'tax.regime_scheduled': {
    entity: 'tax_regime',
    description: 'A tax regime was set from a date, with a reason and a second user’s approval',
  },
  'tax.rate_scheduled': {
    entity: 'tax_rate',
    description: 'A tax rate (VAT, turnover tax or withholding) was set from a date, with a reason and an approval',
  },
  'tax.change_withdrawn': {
    entity: 'tax_change',
    description: 'A tax regime or rate change was withdrawn before it started, with an approval',
  },
  'product.tax_category_scheduled': {
    entity: 'product',
    description: "A product's tax category was set from a date, with a reason",
  },
  'product.tax_category_withdrawn': {
    entity: 'product',
    description: "A product's tax category change was withdrawn before it started",
  },
  'opening_stock.posted': {
    entity: 'opening_stock',
    description: 'Opening stock was posted: lots with batch, expiry and cost brought into a branch',
  },
} as const satisfies Record<string, { entity: string; description: string }>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export const AUDIT_ACTION_CODES = Object.keys(AUDIT_ACTIONS) as AuditAction[];
