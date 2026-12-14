import type { Queryable } from '../../db/tx.js';
import { insertSaleReceipt } from './sales.repository.js';

/**
 * Issues the receipt of a sale, in the sale's own transaction (ADR-0006 §3). V1 has one issuer, `internal`: the
 * pharmacy prints the receipt itself, labelled "not a tax receipt" (ADR-0013 §3). A fiscal issuer (the Ministry of
 * Revenues' e-invoicing) will register the sale and keep the registration number and QR code it returns; sales do
 * not change when it is added.
 */
export interface ReceiptIssuer {
  readonly kind: 'internal';
  issue(tx: Queryable, sale: { id: string; number: string; total: string }): Promise<void>;
}

export const internalReceiptIssuer: ReceiptIssuer = {
  kind: 'internal',
  async issue(tx, sale) {
    await insertSaleReceipt(tx, { saleId: sale.id, issuer: 'internal', fiscalNumber: null, fiscalQr: null });
  },
};
