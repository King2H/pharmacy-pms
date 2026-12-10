export { purchasingRoutes } from './purchasing.routes.js';
/** The inventory's batch trace looks receipts up through this (`DocumentRefLookup`, wired in `app.ts`). */
export { findReceiptRefs as goodsReceiptRefs } from './goodsReceipts.repository.js';
