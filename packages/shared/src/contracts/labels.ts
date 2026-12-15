import { z } from 'zod';
import { EXPIRY_PRECISIONS } from '../expiry.js';
import { PRODUCT_CLASSES } from './products.js';

/**
 * Dispensing labels (#115, FR-RX-6): one per prescription item a sale or a dispensing order gives, with the patient,
 * the medicine, its directions in Amharic and English, the date, the pharmacy and the pharmacist. Read from the
 * documents; only their printing is recorded, and a reprint is audited.
 */

/** Directions in both languages of a label. */
export interface Bilingual {
  en: string;
  am: string;
}

const EN_TIMES = ['', 'once', 'twice', 'three times', 'four times', 'five times', 'six times'];
const AM_COUNTS = ['', 'አንድ', 'ሁለት', 'ሦስት', 'አራት', 'አምስት', 'ስድስት'];
/** n is 1 to 6: the abbreviations and the `1x3` form never say more. */
const timesADay = (n: number): Bilingual => ({ en: `${EN_TIMES[n]} a day`, am: `በቀን ${AM_COUNTS[n]} ጊዜ` });

const WORDS: Record<string, Bilingual> = {
  OD: timesADay(1),
  QD: timesADay(1),
  DAILY: timesADay(1),
  BID: timesADay(2),
  BD: timesADay(2),
  TID: timesADay(3),
  TDS: timesADay(3),
  QID: timesADay(4),
  QDS: timesADay(4),
  PRN: { en: 'when needed', am: 'ሲያስፈልግ' },
  HS: { en: 'at bedtime', am: 'ማታ ከመተኛት በፊት' },
  NOCTE: { en: 'at night', am: 'ማታ' },
  MANE: { en: 'in the morning', am: 'ጠዋት' },
  QAM: { en: 'in the morning', am: 'ጠዋት' },
  STAT: { en: 'at once', am: 'ወዲያውኑ' },
  QOD: { en: 'every other day', am: 'በየሁለት ቀኑ' },
  EOD: { en: 'every other day', am: 'በየሁለት ቀኑ' },
  QW: { en: 'once a week', am: 'በሳምንት አንድ ጊዜ' },
  WEEKLY: { en: 'once a week', am: 'በሳምንት አንድ ጊዜ' },
};

/**
 * What a prescriber's frequency means, in English and Amharic, when it is one of the usual abbreviations (TID, BD,
 * Q8H, PRN, 1x3 …); null when it is not, and the label then shows it only as written. The written text is always
 * printed too: this explains it, it never replaces it.
 */
export function frequencyText(written: string | null): Bilingual | null {
  if (!written) return null;
  const code = written.toUpperCase().replace(/[\s.]/g, '');
  const word = WORDS[code];
  if (word) return word;
  const hours = /^Q(\d{1,2})H(?:RS?)?$/.exec(code);
  if (hours) {
    const n = Number(hours[1]);
    if (n >= 1 && n <= 24) return { en: `every ${n} hours`, am: `በየ${n} ሰዓቱ` };
  }
  const perDay = /^\d+(?:\/\d+)?[X*×]([1-6])$/.exec(code);
  if (perDay) return timesADay(Number(perDay[1]));
  return null;
}

const named = z.object({ nameEn: z.string(), nameAm: z.string().nullable() });
const bilingual = z.object({ en: z.string(), am: z.string() });

export const DispensingLabelSchema = z
  .object({
    lineNo: z.number().int().meta({ description: 'The line of the sale or order it labels.' }),
    product: z.object({
      id: z.uuid(),
      internalCode: z.string(),
      brandName: z.string(),
      strength: z.string().nullable(),
      genericName: z.string().nullable(),
      productClass: z.enum(PRODUCT_CLASSES),
    }),
    quantity: z.number().int(),
    unit: named,
    baseQuantity: z.number().int(),
    dose: z.string().nullable(),
    frequency: z.string().nullable().meta({ description: 'As the prescriber wrote it.' }),
    frequencyText: bilingual.nullable().meta({ description: 'What a usual abbreviation means, in both languages.' }),
    duration: z.string().nullable(),
    route: named.nullable(),
    instructions: z.string().nullable(),
    storage: named.nullable().meta({ description: "The product's storage condition." }),
    batches: z
      .array(z.object({ batchNo: z.string(), expiryDate: z.iso.date(), expiryPrecision: z.enum(EXPIRY_PRECISIONS) }))
      .meta({ description: 'The batches given; none until an order is paid.' }),
  })
  .meta({ id: 'DispensingLabel' });
export type DispensingLabel = z.output<typeof DispensingLabelSchema>;

export const LABEL_DOCUMENT_TYPES = ['sale', 'dispensing_order'] as const;

export const DispensingLabelSheetSchema = z
  .object({
    document: z.object({ type: z.enum(LABEL_DOCUMENT_TYPES), id: z.uuid(), number: z.string() }),
    date: z.iso.date().meta({ description: 'The business date it was dispensed (an order: verified).' }),
    pharmacy: z.object({ nameEn: z.string(), nameAm: z.string().nullable(), licenceNo: z.string().nullable() }),
    branch: z.object({
      nameEn: z.string(),
      nameAm: z.string().nullable(),
      address: z.string().nullable(),
      phone: z.string().nullable(),
    }),
    patient: z.object({ id: z.uuid(), code: z.string(), fullName: z.string() }),
    prescription: z.object({ id: z.uuid(), number: z.string(), prescriber: z.string() }),
    pharmacist: z.object({ id: z.uuid(), name: z.string() }),
    labels: z.array(DispensingLabelSchema),
    prints: z.number().int().meta({ description: 'How many times labels of this dispensing were printed.' }),
  })
  .meta({ id: 'DispensingLabelSheet' });
export type DispensingLabelSheet = z.output<typeof DispensingLabelSheetSchema>;

/** `POST /sales/{id}/labels/prints`, `POST /dispensing-orders/{id}/labels/prints`. */
export const DispensingLabelPrintRequestSchema = z.object({
  lineNos: z
    .array(z.number().int().min(1))
    .min(1)
    .max(100)
    .refine((lines) => new Set(lines).size === lines.length, 'Each line once')
    .meta({ description: 'The lines whose labels are printed.' }),
});
export type DispensingLabelPrintRequest = z.output<typeof DispensingLabelPrintRequestSchema>;

export const DispensingLabelPrintSchema = z
  .object({
    printNo: z.number().int(),
    reprint: z.boolean().meta({ description: 'Labels of this dispensing were printed before: this print is audited.' }),
  })
  .meta({ id: 'DispensingLabelPrint' });
export type DispensingLabelPrint = z.output<typeof DispensingLabelPrintSchema>;
