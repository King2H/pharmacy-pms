/*
 * The sale and customer-payment receipts (#90, #128): drawn at the printable width of a 58 mm or 80 mm roll, in black
 * on white, and printed alone on a page of the roll (the named pages are in the stylesheet's print rules).
 */

const sheet =
  "my-4 border border-dashed border-[#bbb] bg-[#fff] p-[2mm] font-['Noto_Sans_Ethiopic','Nyala',system-ui,sans-serif] text-[11px] leading-[1.3] text-[#000] print:m-0 print:border-none";

/** The receipt itself, at the chosen roll width. */
export const receiptSheet = (width: '58' | '80') =>
  width === '58' ? `${sheet} w-[48mm] [page:receipt-58]` : `${sheet} w-[72mm] [page:receipt-80]`;

/** The letterhead and the one-line labels above and below the lines. */
export const receiptCentred = 'text-center';

/** COPY or VOIDED, boxed across the roll. */
export const receiptStamp =
  'border-2 border-solid border-[#000] text-center text-[1.6em] tracking-[0.3em] [font-weight:700]';

export const receiptLines = 'w-full border-collapse bg-surface';
export const receiptCell = 'border-0 border-b border-solid border-border px-0 py-px text-left align-top';
export const receiptAmount = `${receiptCell} text-right whitespace-nowrap`;
export const receiptDetail = 'text-[0.9em]';

/** The totals: label left, amount right, under a dashed rule. */
export const receiptTotals =
  'm-0 grid grid-cols-[1fr_auto] border-0 border-t border-dashed border-[#000] [&_dd]:m-0 [&_dd]:text-right';

export const receiptBarcode = 'text-center [&_svg]:h-auto [&_svg]:w-full';
