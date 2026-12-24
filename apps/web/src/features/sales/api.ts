import type {
  AllergyCheckInput,
  CloseDayRequest,
  CompleteSaleRequest,
  CounterProduct,
  CounterSettings,
  DayReport,
  Discount,
  DispensingOrder,
  DispensingOrderList,
  DispensingOrderQuery,
  HeldSale,
  HeldSaleList,
  HoldSaleRequest,
  LateEntry,
  PayDispensingOrderRequest,
  PrepareDispensingOrderRequest,
  Receipt,
  ReceiptPrint,
  ReceiptPrintRequest,
  DispensingLabelPrint,
  DispensingLabelSheet,
  Sale,
  SalePaymentRequest,
  SaleReturn,
  SaleReturnRequest,
  StaleHeldSalesRemoved,
  VoidSaleRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

/** A dispensing order as the screen sends it (#113): what the schema fills in may be left out. */
export type OrderRequest = Omit<PrepareDispensingOrderRequest, 'prescriptionId' | 'note' | 'lines'> & {
  prescriptionId?: string | null;
  note?: string;
  lines: { unitId: string; quantity: number; prescriptionItemId?: string }[];
};

/** A payment of an order as the cash desk sends it. */
export type OrderPaymentRequest = Omit<PayDispensingOrderRequest, 'payments' | 'customerId'> & {
  customerId?: string | null;
  payments: SalePaymentRequest[];
};

export type OrderListQuery = Partial<Omit<DispensingOrderQuery, 'payable'>> & { payable?: boolean };

/** A sale as the counter sends it: payments may leave out what the schema fills in. */
export type SaleRequest = Omit<CompleteSaleRequest, 'payments' | 'lines' | 'customerId' | 'prescriptionId'> & {
  customerId?: string | null;
  prescriptionId?: string | null;
  lines: { unitId: string; quantity: number; discount?: Discount; prescriptionItemId?: string }[];
  payments: SalePaymentRequest[];
};

/** A paper sale entered late (#164): a sale as the counter sends it, with no prescription, and its slip. */
export type LateEntryRequest = Omit<SaleRequest, 'prescriptionId' | 'verification' | 'allergyCheck'> & {
  lateEntry: LateEntry;
};

/** Where dispensing labels are printed from: a sale, or a verified dispensing order. */
export interface LabelDocument {
  type: 'sale' | 'dispensing_order';
  id: string;
}
const labelPath = ({ type, id }: LabelDocument) => (type === 'sale' ? `/sales/${id}` : `/dispensing-orders/${id}`);

export const salesApi = {
  settings: (signal?: AbortSignal) => api.get<CounterSettings>('/counter/settings', { signal }),
  product: (id: string, signal?: AbortSignal) => api.get<CounterProduct>(`/counter/products/${id}`, { signal }),
  complete: (body: SaleRequest) => api.post<Sale>('/sales', body),
  lateEntry: (body: LateEntryRequest) => api.post<Sale>('/sales/late-entries', body),
  receipt: (id: string, signal?: AbortSignal) => api.get<Receipt>(`/sales/${id}/receipt`, { signal }),
  printReceipt: (id: string, body: ReceiptPrintRequest) => api.post<ReceiptPrint>(`/sales/${id}/receipt/prints`, body),
  /** Dispensing labels (#115) of a sale or of a dispensing order. */
  labels: (document: LabelDocument, signal?: AbortSignal) =>
    api.get<DispensingLabelSheet>(`${labelPath(document)}/labels`, { signal }),
  printLabels: (document: LabelDocument, lineNos: number[]) =>
    api.post<DispensingLabelPrint>(`${labelPath(document)}/labels/prints`, { lineNos }),
  hold: (body: HoldSaleRequest) => api.post<HeldSale>('/held-sales', body),
  held: (search: string, signal?: AbortSignal) =>
    api.get<HeldSaleList>('/held-sales', { query: { search: search.trim() || undefined }, signal }),
  recall: (id: string) => api.post<HeldSale>(`/held-sales/${id}/recall`, {}),
  discard: (id: string) => api.delete<void>(`/held-sales/${id}`),
  removeStale: () => api.post<StaleHeldSalesRemoved>('/held-sales/remove-stale', {}),
  byNumber: (number: string, signal?: AbortSignal) =>
    api.get<Sale>(`/sales/by-number/${encodeURIComponent(number)}`, { signal }),
  void: (id: string, body: VoidSaleRequest) => api.post<Sale>(`/sales/${id}/void`, body),
  return: (body: SaleReturnRequest) => api.post<SaleReturn>('/sale-returns', body),
  day: (date: string | null, signal?: AbortSignal) =>
    api.get<DayReport>('/day-close', { query: { date: date ?? undefined }, signal }),
  closeDay: (body: CloseDayRequest) => api.post<DayReport>('/day-close', body),
  orders: (query: OrderListQuery, signal?: AbortSignal) =>
    api.get<DispensingOrderList>('/dispensing-orders', {
      query: { ...query, payable: query.payable === undefined ? undefined : String(query.payable) },
      signal,
    }),
  order: (id: string, signal?: AbortSignal) => api.get<DispensingOrder>(`/dispensing-orders/${id}`, { signal }),
  prepareOrder: (body: OrderRequest) => api.post<DispensingOrder>('/dispensing-orders', body),
  verifyOrder: (id: string, counsellingNote: string, allergyCheck: AllergyCheckInput | undefined) =>
    api.post<DispensingOrder>(`/dispensing-orders/${id}/verify`, { counsellingNote, allergyCheck }),
  cancelOrder: (id: string, reason: string) => api.post<DispensingOrder>(`/dispensing-orders/${id}/cancel`, { reason }),
  payOrder: (id: string, body: OrderPaymentRequest) => api.post<Sale>(`/dispensing-orders/${id}/pay`, body),
};
