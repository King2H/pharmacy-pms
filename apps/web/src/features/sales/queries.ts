import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AllergyCheckInput,
  CloseDayRequest,
  ReceiptPrintRequest,
  SaleReturnRequest,
  VoidSaleRequest,
} from '@pms/shared';
import {
  salesApi,
  type LabelDocument,
  type OrderListQuery,
  type OrderPaymentRequest,
  type OrderRequest,
  type LateEntryRequest,
  type SaleRequest,
} from './api.js';

export const salesKeys = {
  all: ['sales'] as const,
  settings: () => [...salesKeys.all, 'settings'] as const,
  product: (id: string) => [...salesKeys.all, 'product', id] as const,
  receipt: (id: string) => [...salesKeys.all, 'receipt', id] as const,
  labels: (document: LabelDocument) => [...salesKeys.all, 'labels', document.type, document.id] as const,
  held: () => [...salesKeys.all, 'held'] as const,
  heldFound: (search: string) => [...salesKeys.held(), search.trim()] as const,
  byNumber: (number: string) => [...salesKeys.all, 'by-number', number.trim().toUpperCase()] as const,
  day: (date: string | null) => [...salesKeys.all, 'day', date ?? 'today'] as const,
  orders: () => [...salesKeys.all, 'orders'] as const,
  orderList: (query: OrderListQuery) => [...salesKeys.orders(), 'list', query] as const,
  order: (id: string) => [...salesKeys.orders(), id] as const,
};

export const useCounterSettings = () =>
  useQuery({ queryKey: salesKeys.settings(), queryFn: ({ signal }) => salesApi.settings(signal) });

/** A product at the counter, read fresh each time it is added: price and stock move during the day. */
export const counterProductQuery = (id: string) => ({
  queryKey: salesKeys.product(id),
  queryFn: ({ signal }: { signal?: AbortSignal }) => salesApi.product(id, signal),
  staleTime: 0,
});

/** Completing a sale changes stock and the shift's cash: what the counter shows is read again. */
export function useCompleteSale() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: SaleRequest) => salesApi.complete(body),
    onSuccess: () => client.invalidateQueries({ queryKey: salesKeys.all }),
  });
}

/** Enters a paper sale late (#164): sold and counted like any sale. */
export function useLateEntry() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: LateEntryRequest) => salesApi.lateEntry(body),
    onSuccess: () => client.invalidateQueries({ queryKey: salesKeys.all }),
  });
}

export const useReceipt = (id: string) =>
  useQuery({ queryKey: salesKeys.receipt(id), queryFn: ({ signal }) => salesApi.receipt(id, signal) });

/** A print is recorded before the browser prints it: the answer says whether it is a COPY. */
export function usePrintReceipt(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ReceiptPrintRequest) => salesApi.printReceipt(id, body),
    onSuccess: () => client.invalidateQueries({ queryKey: salesKeys.receipt(id) }),
  });
}

/** The branch's held sales (#91), found by search; others hold and recall them too, so they are read fresh. */
export const useHeldSales = (search: string) =>
  useQuery({
    queryKey: salesKeys.heldFound(search),
    queryFn: ({ signal }) => salesApi.held(search, signal),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });

/** Holding, recalling and removing held sales change the list. */
function useHeldChange<T, R>(mutationFn: (input: T) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => client.invalidateQueries({ queryKey: salesKeys.held() }),
  });
}

export const useHoldSale = () => useHeldChange(salesApi.hold);
export const useRecallSale = () => useHeldChange(salesApi.recall);
export const useDiscardHeldSale = () => useHeldChange(salesApi.discard);
export const useRemoveStaleHeldSales = () => useHeldChange((_: void) => salesApi.removeStale());

/** A sale found by its number, as typed or scanned from its receipt (#92); read fresh, others correct it too. */
export const useSaleByNumber = (number: string) =>
  useQuery({
    queryKey: salesKeys.byNumber(number),
    queryFn: ({ signal }) => salesApi.byNumber(number.trim(), signal),
    enabled: number.trim() !== '',
    staleTime: 0,
    retry: false,
  });

/** A void or a return changes the sale, stock and the shift's cash: everything sales shows is read again. */
function useSaleCorrection<T, R>(mutationFn: (input: T) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => client.invalidateQueries({ queryKey: salesKeys.all }) });
}

export const useVoidSale = () =>
  useSaleCorrection(({ id, body }: { id: string; body: VoidSaleRequest }) => salesApi.void(id, body));

export const useReturnSale = () => useSaleCorrection((body: SaleReturnRequest) => salesApi.return(body));

/** A business day's report (#94): read fresh, as sales go on until the day is closed. */
export const useDayReport = (date: string | null) =>
  useQuery({
    queryKey: salesKeys.day(date),
    queryFn: ({ signal }) => salesApi.day(date, signal),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });

/** Closing the day locks it; every day report is read again. */
export function useCloseDay() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CloseDayRequest) => salesApi.closeDay(body),
    onSuccess: () => client.invalidateQueries({ queryKey: [...salesKeys.all, 'day'] }),
  });
}

/** The branch's dispensing orders (#113): others prepare, verify and pay them, so they are read fresh. */
export const useDispensingOrders = (query: OrderListQuery) =>
  useQuery({
    queryKey: salesKeys.orderList(query),
    queryFn: ({ signal }) => salesApi.orders(query, signal),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });

export const dispensingOrderQuery = (id: string) => ({
  queryKey: salesKeys.order(id),
  queryFn: ({ signal }: { signal?: AbortSignal }) => salesApi.order(id, signal),
  staleTime: 0,
});

export const useDispensingOrder = (id: string | undefined) =>
  useQuery({ ...dispensingOrderQuery(id ?? ''), enabled: id !== undefined });

/** Preparing, verifying and cancelling an order change the lists. */
function useOrderChange<T, R>(mutationFn: (input: T) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => client.invalidateQueries({ queryKey: salesKeys.orders() }) });
}

export const usePrepareOrder = () => useOrderChange((body: OrderRequest) => salesApi.prepareOrder(body));
export const useVerifyOrder = () =>
  useOrderChange(
    ({
      id,
      counsellingNote,
      allergyCheck,
    }: {
      id: string;
      counsellingNote: string;
      allergyCheck: AllergyCheckInput | undefined;
    }) => salesApi.verifyOrder(id, counsellingNote, allergyCheck),
  );
export const useCancelOrder = () =>
  useOrderChange(({ id, reason }: { id: string; reason: string }) => salesApi.cancelOrder(id, reason));

/** Paying an order completes a sale: stock, the shift's cash and the orders are read again. */
export function usePayOrder() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: OrderPaymentRequest }) => salesApi.payOrder(id, body),
    onSuccess: () => client.invalidateQueries({ queryKey: salesKeys.all }),
  });
}

export const useLabels = (document: LabelDocument) =>
  useQuery({ queryKey: salesKeys.labels(document), queryFn: ({ signal }) => salesApi.labels(document, signal) });

/** Records a print of dispensing labels; the count of prints is read again (an order and its sale share it). */
export function usePrintLabels(document: LabelDocument) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (lineNos: number[]) => salesApi.printLabels(document, lineNos),
    onSuccess: () => client.invalidateQueries({ queryKey: [...salesKeys.all, 'labels'] }),
  });
}
