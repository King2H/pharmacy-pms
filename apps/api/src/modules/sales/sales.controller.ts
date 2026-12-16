import {
  CancelDispensingOrderRequestSchema,
  CloseDayRequestSchema,
  CompleteSaleRequestSchema,
  CustomerStatementQuerySchema,
  DayReportQuerySchema,
  DispensingOrderQuerySchema,
  HeldSaleQuerySchema,
  HoldSaleRequestSchema,
  IdParamsSchema,
  PayDispensingOrderRequestSchema,
  PrepareDispensingOrderRequestSchema,
  ReceiptPrintRequestSchema,
  DispensingLabelPrintRequestSchema,
  SaleNumberParamsSchema,
  SaleReturnRequestSchema,
  VerifyDispensingOrderRequestSchema,
  VoidSaleRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { counterProduct, counterSettings } from './counter.service.js';
import { getCustomerCredit, getCustomerStatement } from './credit.service.js';
import {
  cancelDispensingOrder,
  getDispensingOrder,
  listDispensingOrders,
  payDispensingOrder,
  prepareDispensingOrder,
  verifyDispensingOrder,
} from './dispensingOrders.service.js';
import { discardHeldSale, holdSale, listHeldSales, recallHeldSale, removeStaleHeldSales } from './heldSales.service.js';
import { getLabels, printLabels, type LabelDocument } from './labels.service.js';
import { getReceipt, printReceipt } from './receipts.service.js';
import { closeDay, getDayReport } from './dayClose.service.js';
import { findSaleByNumber, getSaleReturn, returnSale, voidSale } from './returns.service.js';
import { completeSale, getSale, type SaleActor } from './sales.service.js';

export const completeSaleSchemas = { body: CompleteSaleRequestSchema };
export const getSaleSchemas = { params: IdParamsSchema };
export const counterProductSchemas = { params: IdParamsSchema };
export const getReceiptSchemas = { params: IdParamsSchema };
export const printReceiptSchemas = { params: IdParamsSchema, body: ReceiptPrintRequestSchema };
export const labelsSchemas = { params: IdParamsSchema };
export const printLabelsSchemas = { params: IdParamsSchema, body: DispensingLabelPrintRequestSchema };
export const holdSaleSchemas = { body: HoldSaleRequestSchema };
export const listHeldSalesSchemas = { query: HeldSaleQuerySchema };
export const heldSaleSchemas = { params: IdParamsSchema };
export const saleByNumberSchemas = { params: SaleNumberParamsSchema };
export const voidSaleSchemas = { params: IdParamsSchema, body: VoidSaleRequestSchema };
export const returnSaleSchemas = { body: SaleReturnRequestSchema };
export const getSaleReturnSchemas = { params: IdParamsSchema };
export const customerCreditSchemas = { params: IdParamsSchema };
export const dayReportSchemas = { query: DayReportQuerySchema };
export const closeDaySchemas = { body: CloseDayRequestSchema };
export const customerStatementSchemas = { params: IdParamsSchema, query: CustomerStatementQuerySchema };
export const prepareDispensingOrderSchemas = { body: PrepareDispensingOrderRequestSchema };
export const listDispensingOrdersSchemas = { query: DispensingOrderQuerySchema };
export const dispensingOrderSchemas = { params: IdParamsSchema };
export const verifyDispensingOrderSchemas = { params: IdParamsSchema, body: VerifyDispensingOrderRequestSchema };
export const cancelDispensingOrderSchemas = { params: IdParamsSchema, body: CancelDispensingOrderRequestSchema };
export const payDispensingOrderSchemas = { params: IdParamsSchema, body: PayDispensingOrderRequestSchema };

export function salesController(db: Queryable, limiter: AttemptLimiter) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  /** Dispensing labels (#115) are printed from a sale or from a dispensing order. */
  const labelHandlers = (type: LabelDocument['type']) => ({
    async read(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, labelsSchemas);
      res.json(await getLabels(db, branchOf(req), { type, id: params.id }));
    },
    async print(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, printLabelsSchemas);
      res.status(201).json(await printLabels(db, actorOf(req), branchOf(req), { type, id: params.id }, body));
    },
  });
  const actorOf = (req: Request): SaleActor => {
    const { permissions, user } = signedIn(req);
    return { ...auditActor(req), userId: user.id, permissions };
  };
  const withCost = (req: Request) => signedIn(req).permissions.includes('costs.view');
  const clientOf = (req: Request) => ({ ip: req.ip, userAgent: req.get('user-agent') });
  return {
    async prepareOrder(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, prepareDispensingOrderSchemas);
      res.status(201).json(await prepareDispensingOrder(db, actorOf(req), branchOf(req), body));
    },

    async listOrders(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listDispensingOrdersSchemas);
      res.json(await listDispensingOrders(db, actorOf(req), branchOf(req), query));
    },

    async getOrder(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, dispensingOrderSchemas);
      res.json(await getDispensingOrder(db, actorOf(req), branchOf(req), params.id));
    },

    async verifyOrder(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, verifyDispensingOrderSchemas);
      const actor = { ...actorOf(req), granted: signedIn(req).granted };
      res.json(await verifyDispensingOrder(db, actor, branchOf(req), params.id, body));
    },

    async cancelOrder(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, cancelDispensingOrderSchemas);
      res.json(await cancelDispensingOrder(db, actorOf(req), branchOf(req), params.id, body));
    },

    async payOrder(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, payDispensingOrderSchemas);
      const context = { limiter, client: clientOf(req) };
      const { sale, replayed } = await payDispensingOrder(db, context, actorOf(req), branchOf(req), params.id, body);
      res.status(replayed ? 200 : 201).json(sale);
    },

    async complete(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, completeSaleSchemas);
      const context = { limiter, client: clientOf(req) };
      const { sale, replayed } = await completeSale(db, context, actorOf(req), branchOf(req), body);
      res.status(replayed ? 200 : 201).json(sale);
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getSaleSchemas);
      res.json(await getSale(db, branchOf(req), params.id, withCost(req)));
    },

    async byNumber(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, saleByNumberSchemas);
      res.json(await findSaleByNumber(db, branchOf(req), params.number, withCost(req)));
    },

    async void(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, voidSaleSchemas);
      const context = { limiter, client: clientOf(req) };
      res.json(await voidSale(db, context, actorOf(req), branchOf(req), params.id, body));
    },

    async return(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, returnSaleSchemas);
      const { saleReturn, replayed } = await returnSale(
        db,
        { limiter, client: clientOf(req) },
        actorOf(req),
        branchOf(req),
        body,
      );
      res.status(replayed ? 200 : 201).json(saleReturn);
    },

    async getReturn(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getSaleReturnSchemas);
      res.json(await getSaleReturn(db, branchOf(req), params.id, withCost(req)));
    },

    async receipt(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getReceiptSchemas);
      res.json(await getReceipt(db, branchOf(req), params.id));
    },

    async printReceipt(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, printReceiptSchemas);
      res.status(201).json(await printReceipt(db, actorOf(req), branchOf(req), params.id, body));
    },

    saleLabels: labelHandlers('sale').read,
    printSaleLabels: labelHandlers('sale').print,
    orderLabels: labelHandlers('dispensing_order').read,
    printOrderLabels: labelHandlers('dispensing_order').print,

    async hold(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, holdSaleSchemas);
      res.status(201).json(await holdSale(db, signedIn(req).user.id, branchOf(req), body));
    },

    async listHeld(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listHeldSalesSchemas);
      res.json(await listHeldSales(db, branchOf(req), query));
    },

    async recall(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, heldSaleSchemas);
      res.json(await recallHeldSale(db, branchOf(req), params.id));
    },

    async discardHeld(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, heldSaleSchemas);
      await discardHeldSale(db, auditActor(req), branchOf(req), params.id);
      res.status(204).end();
    },

    async removeStaleHeld(req: Request, res: Response): Promise<void> {
      res.json(await removeStaleHeldSales(db, auditActor(req), branchOf(req)));
    },

    async customerCredit(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, customerCreditSchemas);
      res.json(await getCustomerCredit(db, params.id));
    },

    async customerStatement(req: Request, res: Response): Promise<void> {
      const { params, query } = valid(req, customerStatementSchemas);
      res.json(await getCustomerStatement(db, branchOf(req), params.id, query));
    },

    async dayReport(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, dayReportSchemas);
      res.json(await getDayReport(db, branchOf(req), query));
    },

    async closeDay(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, closeDaySchemas);
      res.status(201).json(await closeDay(db, actorOf(req), branchOf(req), body));
    },

    async counterSettings(req: Request, res: Response): Promise<void> {
      res.json(await counterSettings(db, branchOf(req), signedIn(req).user.id));
    },

    async counterProduct(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, counterProductSchemas);
      res.json(await counterProduct(db, branchOf(req), params.id));
    },
  };
}
