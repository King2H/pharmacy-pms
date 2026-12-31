import type { DocumentRef } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { textLink } from '../../components/ui/styles.js';
import { Link } from 'react-router';

const PAGES: Record<string, (id: string) => string> = {
  GRN: (id) => `/goods-receipts/${id}`,
  TRF: (id) => `/stock-transfers/${id}`,
  RCL: (id) => `/recalls/${id}`,
  BCR: (id) => `/batch-corrections/${id}`,
  ADJ: (id) => `/stock-adjustments/${id}`,
  CNT: (id) => `/stock-counts/${id}`,
  OPN: () => '/opening-stock',
  DSP: (id) => `/disposals/${id}`,
  SUR: (id) => `/supplier-returns/${id}`,
  // A sale's movements and its void's both carry the sale.
  SAL: (id) => `/sales/${id}/receipt`,
  VOD: (id) => `/sales/${id}/receipt`,
};

/** A document of the batch trace or a movement history: its number, linked to its page where there is one. */
export function DocumentLink({ document }: { document: DocumentRef }) {
  const { t } = useTranslation();
  const label = document.number ?? t(`batches.docTypes.${document.type}`, { defaultValue: document.type });
  const page = PAGES[document.type];
  return (
    <>
      {page ? (
        <Link to={page(document.id)} className={textLink}>
          {label}
        </Link>
      ) : (
        label
      )}
      {document.party && ` · ${document.party}`}
    </>
  );
}
