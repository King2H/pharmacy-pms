import { parseCsv, toCsv } from '@pms/shared';
import type { TFunction } from 'i18next';
import { readXlsx, writeXlsx } from '../../lib/xlsx.js';

/** A chosen import file's cells: Excel's first sheet, or CSV (UTF-8). */
export async function readImportFile(file: File): Promise<string[][]> {
  if (/\.xlsx$/i.test(file.name)) return readXlsx(await file.arrayBuffer());
  return parseCsv(await file.text());
}

export interface ImportTemplate {
  /** The data sheet's name, and the start of the template's file name. */
  sheet: string;
  columns: readonly string[];
  required: readonly string[];
  /** Where each column's help is in the texts: `<helpKey>.<column>.what` and `.example`. */
  helpKey: string;
}

/** The template workbook: an empty data sheet with the columns, and a Help sheet in the user's language. */
export function templateWorkbook(t: TFunction, template: ImportTemplate): Uint8Array {
  const help = template.columns.map((column) => [
    column,
    template.required.includes(column) ? t('imports.help.yes') : '',
    t(`${template.helpKey}.${column}.what`),
    t(`${template.helpKey}.${column}.example`),
  ]);
  return writeXlsx([
    { name: template.sheet, rows: [[...template.columns]] },
    {
      name: t('imports.help.sheet'),
      rows: [
        [t('imports.help.column'), t('imports.help.required'), t('imports.help.what'), t('imports.help.example')],
        ...help,
      ],
      widths: [22, 12, 80, 26],
    },
  ]);
}

/** The CSV template: the header row, with a byte-order mark so Excel reads Amharic as UTF-8. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);
export const templateCsv = (columns: readonly string[]) => BYTE_ORDER_MARK + toCsv([[...columns]]);

/** Saves data as a file through the browser. */
export function download(name: string, data: string | Uint8Array, type: string): void {
  const url = URL.createObjectURL(new Blob([typeof data === 'string' ? data : new Uint8Array(data)], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
