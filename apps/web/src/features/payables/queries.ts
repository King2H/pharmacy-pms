import type {
  CreateSupplierCreditNoteBody,
  CreateSupplierPaymentBody,
  PayablesQuery,
  SupplierInvoiceQuery,
  SupplierPaymentQuery,
  VoidPayableDocumentRequest,
} from '@pms/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { payablesApi } from './api.js';

/** Everything payable moves together: a payment or credit note changes invoices, balances and ageing. */
export const payablesKeys = {
  all: ['payables'] as const,
  ageing: (query: PayablesQuery) => [...payablesKeys.all, 'ageing', query] as const,
  invoices: (query: Partial<SupplierInvoiceQuery>) => [...payablesKeys.all, 'invoices', query] as const,
  invoice: (id: string) => [...payablesKeys.all, 'invoice', id] as const,
  payments: (query: Partial<SupplierPaymentQuery>) => [...payablesKeys.all, 'payments', query] as const,
  payment: (id: string) => [...payablesKeys.all, 'payment', id] as const,
};

export const usePayables = (query: PayablesQuery) =>
  useQuery({
    queryKey: payablesKeys.ageing(query),
    queryFn: ({ signal }) => payablesApi.ageing(query, signal),
    placeholderData: keepPreviousData,
  });

export const useSupplierInvoices = (query: Partial<SupplierInvoiceQuery>, enabled = true) =>
  useQuery({
    queryKey: payablesKeys.invoices(query),
    queryFn: ({ signal }) => payablesApi.invoices(query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useSupplierInvoice = (id: string) =>
  useQuery({ queryKey: payablesKeys.invoice(id), queryFn: ({ signal }) => payablesApi.invoice(id, signal) });

export const useSupplierPayments = (query: Partial<SupplierPaymentQuery>) =>
  useQuery({
    queryKey: payablesKeys.payments(query),
    queryFn: ({ signal }) => payablesApi.payments(query, signal),
    placeholderData: keepPreviousData,
  });

export const useSupplierPayment = (id: string) =>
  useQuery({ queryKey: payablesKeys.payment(id), queryFn: ({ signal }) => payablesApi.payment(id, signal) });

function usePayablesMutation<V, R>(mutationFn: (variables: V) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => client.invalidateQueries({ queryKey: payablesKeys.all }) });
}

export const usePaySupplier = () => usePayablesMutation((body: CreateSupplierPaymentBody) => payablesApi.pay(body));
export const useVoidSupplierPayment = (id: string) =>
  usePayablesMutation((body: VoidPayableDocumentRequest) => payablesApi.voidPayment(id, body));
export const useCreditSupplier = () =>
  usePayablesMutation((body: CreateSupplierCreditNoteBody) => payablesApi.credit(body));
export const useVoidSupplierCreditNote = () =>
  usePayablesMutation(({ id, ...body }: VoidPayableDocumentRequest & { id: string }) =>
    payablesApi.voidCreditNote(id, body),
  );
