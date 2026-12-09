import { gtinCheckDigit } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from './tx.js';

/**
 * A reference catalogue for performance tests and demos (#41): by default 15,000 products with generics, units
 * and barcodes, the size NFR-1 is measured at. Deterministic: the same seed gives the same catalogue, so a
 * performance figure can be compared between runs. Brand names are invented; about one in twenty is written in
 * Ethiopic, some with homophone letters, as Amharic labels are.
 */

/** Common INNs with an ATC code, a usual form, strengths and class. */
const GENERICS: readonly [
  inn: string,
  atc: string,
  form: Form,
  strengths: readonly number[],
  unit: string,
  rx: boolean,
][] = [
  ['Paracetamol', 'N02BE01', 'tablet', [500, 1000], 'mg', false],
  ['Ibuprofen', 'M01AE01', 'tablet', [200, 400], 'mg', false],
  ['Amoxicillin', 'J01CA04', 'capsule', [250, 500], 'mg', true],
  ['Amoxicillin and clavulanic acid', 'J01CR02', 'tablet', [625, 1000], 'mg', true],
  ['Azithromycin', 'J01FA10', 'tablet', [250, 500], 'mg', true],
  ['Ciprofloxacin', 'J01MA02', 'tablet', [250, 500], 'mg', true],
  ['Doxycycline', 'J01AA02', 'capsule', [100], 'mg', true],
  ['Metronidazole', 'P01AB01', 'tablet', [250, 500], 'mg', true],
  ['Cotrimoxazole', 'J01EE01', 'tablet', [480, 960], 'mg', true],
  ['Ceftriaxone', 'J01DD04', 'injection', [500, 1000], 'mg', true],
  ['Cefalexin', 'J01DB01', 'capsule', [250, 500], 'mg', true],
  ['Artemether and lumefantrine', 'P01BF01', 'tablet', [120], 'mg', true],
  ['Metformin', 'A10BA02', 'tablet', [500, 850, 1000], 'mg', true],
  ['Glibenclamide', 'A10BB01', 'tablet', [5], 'mg', true],
  ['Amlodipine', 'C08CA01', 'tablet', [5, 10], 'mg', true],
  ['Enalapril', 'C09AA02', 'tablet', [5, 10, 20], 'mg', true],
  ['Lisinopril', 'C09AA03', 'tablet', [5, 10, 20], 'mg', true],
  ['Hydrochlorothiazide', 'C03AA03', 'tablet', [25, 50], 'mg', true],
  ['Atenolol', 'C07AB03', 'tablet', [50, 100], 'mg', true],
  ['Atorvastatin', 'C10AA05', 'tablet', [10, 20, 40], 'mg', true],
  ['Omeprazole', 'A02BC01', 'capsule', [20, 40], 'mg', false],
  ['Ranitidine', 'A02BA02', 'tablet', [150], 'mg', false],
  ['Albendazole', 'P02CA03', 'tablet', [400], 'mg', false],
  ['Mebendazole', 'P02CA01', 'tablet', [100, 500], 'mg', false],
  ['Salbutamol', 'R03CC02', 'syrup', [2], 'mg/5mL', true],
  ['Prednisolone', 'H02AB06', 'tablet', [5], 'mg', true],
  ['Diclofenac', 'M01AB05', 'tablet', [50, 75], 'mg', false],
  ['Loratadine', 'R06AX13', 'tablet', [10], 'mg', false],
  ['Cetirizine', 'R06AE07', 'tablet', [10], 'mg', false],
  ['Chlorphenamine', 'R06AB04', 'tablet', [4], 'mg', false],
  ['Ferrous sulfate', 'B03AA07', 'tablet', [200], 'mg', false],
  ['Folic acid', 'B03BB01', 'tablet', [5], 'mg', false],
  ['Oral rehydration salts', 'A07CA', 'powder', [20.5], 'g', false],
  ['Zinc sulfate', 'A12CB01', 'tablet', [20], 'mg', false],
  ['Fluconazole', 'J02AC01', 'capsule', [50, 150], 'mg', true],
  ['Clotrimazole', 'D01AC01', 'cream', [1], '%', false],
  ['Hydrocortisone', 'D07AA02', 'cream', [1], '%', false],
  ['Tetracycline', 'S01AA09', 'ointment', [1], '%', true],
  ['Gentamicin', 'J01GB03', 'injection', [80], 'mg', true],
  ['Diazepam', 'N05BA01', 'tablet', [5], 'mg', true],
  ['Tramadol', 'N02AX02', 'capsule', [50], 'mg', true],
  ['Carbamazepine', 'N03AF01', 'tablet', [200], 'mg', true],
  ['Phenobarbital', 'N03AA02', 'tablet', [30, 100], 'mg', true],
  ['Insulin human', 'A10AB01', 'injection', [100], 'IU/mL', true],
  ['Vitamin B complex', 'A11EA', 'tablet', [1], 'mg', false],
  ['Ascorbic acid', 'A11GA01', 'tablet', [500], 'mg', false],
  ['Magnesium hydroxide', 'A02AA04', 'syrup', [400], 'mg/5mL', false],
  ['Losartan', 'C09CA01', 'tablet', [50, 100], 'mg', true],
  ['Nifedipine', 'C08CA05', 'tablet', [20], 'mg', true],
  ['Furosemide', 'C03CA01', 'tablet', [40], 'mg', true],
];

type Form = 'tablet' | 'capsule' | 'syrup' | 'injection' | 'cream' | 'ointment' | 'powder';

/** The dosage form reference code of each form. */
export const FORM_CODES: Record<Form, string> = {
  tablet: 'tablet',
  capsule: 'capsule',
  syrup: 'syrup',
  injection: 'injection',
  cream: 'cream',
  ointment: 'ointment',
  powder: 'sachet',
};

/** Units by form: [English, Amharic, factor, sellable]. The first is the base unit. */
const UNITS: Record<Form, readonly [string, string, number, boolean][]> = {
  tablet: [
    ['Tablet', 'ኪኒን', 1, true],
    ['Strip', 'ስትሪፕ', 10, true],
    ['Box', 'ሣጥን', 100, true],
  ],
  capsule: [
    ['Capsule', 'ካፕሱል', 1, true],
    ['Strip', 'ስትሪፕ', 10, true],
    ['Box', 'ሣጥን', 100, false],
  ],
  syrup: [
    ['Bottle', 'ጠርሙስ', 1, true],
    ['Carton', 'ካርቶን', 24, false],
  ],
  injection: [
    ['Vial', 'ቫያል', 1, true],
    ['Box', 'ሣጥን', 10, true],
  ],
  cream: [
    ['Tube', 'ቲዩብ', 1, true],
    ['Carton', 'ካርቶን', 12, false],
  ],
  ointment: [
    ['Tube', 'ቲዩብ', 1, true],
    ['Carton', 'ካርቶን', 12, false],
  ],
  powder: [
    ['Sachet', 'ፓኬት', 1, true],
    ['Box', 'ሣጥን', 50, true],
  ],
};

const LATIN = [
  'ab',
  'ax',
  'cal',
  'cor',
  'dex',
  'fla',
  'gen',
  'lex',
  'lor',
  'max',
  'med',
  'mox',
  'nor',
  'pan',
  'pra',
  'ren',
  'sal',
  'ter',
  'tri',
  'val',
  'vex',
  'zen',
  'zol',
  'cin',
  'dol',
  'fen',
  'kar',
  'lin',
  'ral',
  'tor',
];
/** Ethiopic syllables, homophone letters among them (ሐ ሠ ዐ ፀ). */
const ETHIOPIC = ['ሐ', 'ሰ', 'ሠ', 'ዐ', 'ፀ', 'ና', 'ዶ', 'ል', 'ፋ', 'ማ', 'ቤ', 'ራ', 'ሜ', 'ዲ', 'ኮ', 'ቲ', 'ጤ', 'ና', 'ሊ', 'ብ'];

/** A small deterministic random generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DatasetUnit {
  nameEn: string;
  nameAm: string;
  factor: number;
  isSellable: boolean;
  barcodes: string[];
}

export interface DatasetProduct {
  internalCode: string;
  brandName: string;
  inn: string;
  form: Form;
  strengthValue: string;
  strengthUnit: string;
  productClass: 'otc' | 'rx';
  units: DatasetUnit[];
}

export interface ReferenceDataset {
  generics: { innName: string; atcCode: string }[];
  products: DatasetProduct[];
}

/** An EAN-13 that is unique per product and unit: 50, eight digits of the product, two of the unit, check digit. */
export function datasetBarcode(product: number, unit: number): string {
  const twelve = `50${String(product).padStart(8, '0')}${String(unit).padStart(2, '0')}`;
  return twelve + String(gtinCheckDigit(twelve));
}

export function generateReferenceDataset(options: { products?: number; seed?: number } = {}): ReferenceDataset {
  const count = options.products ?? 15_000;
  const next = random(options.seed ?? 41);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
  const products: DatasetProduct[] = [];
  for (let i = 1; i <= count; i += 1) {
    const [inn, , form, strengths, unit, rx] = pick(GENERICS);
    const ethiopic = next() < 0.05;
    const syllables = 2 + Math.floor(next() * 2);
    const brand = ethiopic
      ? Array.from({ length: syllables + 1 }, () => pick(ETHIOPIC)).join('')
      : Array.from({ length: syllables }, () => pick(LATIN)).join('');
    const units = UNITS[form].map(([nameEn, nameAm, factor, isSellable], u) => ({
      nameEn,
      nameAm,
      factor,
      isSellable,
      // Most packs carry the manufacturer's barcode; a single tablet does not.
      barcodes: factor === 1 && (form === 'tablet' || form === 'capsule') ? [] : [datasetBarcode(i, u)],
    }));
    products.push({
      internalCode: `RD-${String(i).padStart(6, '0')}`,
      brandName: ethiopic ? brand : brand.charAt(0).toUpperCase() + brand.slice(1),
      inn,
      form,
      strengthValue: String(pick(strengths)),
      strengthUnit: unit,
      productClass: rx ? 'rx' : 'otc',
      units,
    });
  }
  return { generics: GENERICS.map(([innName, atcCode]) => ({ innName, atcCode })), products };
}

const BATCH = 1000;

function* batches<T>(rows: readonly T[]): Generator<T[]> {
  for (let i = 0; i < rows.length; i += BATCH) yield rows.slice(i, i + BATCH);
}

/**
 * Loads a dataset into an empty catalogue, in one transaction (`db` should be one). Every product is a medicine.
 * Answers what it added.
 */
export async function loadReferenceDataset(
  db: Queryable,
  dataset: ReferenceDataset,
): Promise<{ generics: number; products: number; units: number; barcodes: number }> {
  const existing = await db.selectFrom('product').select('id').limit(1).executeTakeFirst();
  if (existing) throw new Error('The catalogue already has products: the reference dataset loads into an empty one');
  const category = await db
    .selectFrom('product_category')
    .select('id')
    .where('code', '=', 'medicine')
    .executeTakeFirstOrThrow();
  const forms = new Map(
    (await db.selectFrom('dosage_form').select(['id', 'code']).execute()).map((row) => [row.code, row.id]),
  );

  const genericIds = new Map<string, string>();
  for (const generic of dataset.generics) {
    const row = await db
      .insertInto('generic')
      .values({ inn_name: generic.innName, atc_code: generic.atcCode })
      .onConflict((oc) => oc.expression(sql`lower(inn_name)`).doUpdateSet({ updated_at: sql`now()` }))
      .returning('id')
      .executeTakeFirstOrThrow();
    genericIds.set(generic.innName, row.id);
  }

  let units = 0;
  let barcodes = 0;
  for (const chunk of batches(dataset.products)) {
    const ids = await db
      .insertInto('product')
      .values(
        chunk.map((p) => ({
          internal_code: p.internalCode,
          brand_name: p.brandName,
          generic_id: genericIds.get(p.inn) ?? null,
          strength_value: p.strengthValue,
          strength_unit: p.strengthUnit,
          dosage_form_id: forms.get(FORM_CODES[p.form]) ?? null,
          category_id: category.id,
          product_class: p.productClass,
        })),
      )
      .returning(['id', 'internal_code'])
      .execute();
    const productId = new Map(ids.map((row) => [row.internal_code, row.id]));
    const unitRows = chunk.flatMap((p) =>
      p.units.map((u) => ({
        product_id: productId.get(p.internalCode) as string,
        name_en: u.nameEn,
        name_am: u.nameAm,
        factor: u.factor,
        is_sellable: u.isSellable,
        barcodes: u.barcodes,
      })),
    );
    const inserted = await db
      .insertInto('product_unit')
      .values(unitRows.map(({ barcodes: _barcodes, ...row }) => row))
      .returning(['id', 'product_id', 'factor'])
      .execute();
    const unitId = new Map(inserted.map((row) => [`${row.product_id}:${row.factor}`, row.id]));
    const barcodeRows = unitRows.flatMap((u) =>
      u.barcodes.map((barcode) => ({
        product_unit_id: unitId.get(`${u.product_id}:${u.factor}`) as string,
        barcode,
        source: 'manufacturer',
      })),
    );
    if (barcodeRows.length > 0) await db.insertInto('product_barcode').values(barcodeRows).execute();
    units += inserted.length;
    barcodes += barcodeRows.length;
  }
  return { generics: genericIds.size, products: dataset.products.length, units, barcodes };
}
