import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

/**
 * Excel workbooks (.xlsx) for imports and their templates (#42): the first sheet's cells as text, and simple
 * workbooks of text cells. An .xlsx is a zip of XML parts (ECMA-376); only what imports need is read: shared
 * and inline strings, numbers as Excel stored them (so a barcode keeps every digit), and gaps between cells.
 */

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELATIONSHIPS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function xml(files: Record<string, Uint8Array>, path: string): Document | null {
  const file = files[path];
  return file ? new DOMParser().parseFromString(strFromU8(file), 'application/xml') : null;
}

const all = (node: Document | Element, name: string) => Array.from(node.getElementsByTagNameNS('*', name));

/** The text of a string item: its own <t>, or its rich-text runs, without phonetic hints. */
const itemText = (item: Element) =>
  all(item, 't')
    .filter((t) => t.parentElement?.localName !== 'rPh')
    .map((t) => t.textContent ?? '')
    .join('');

/** "AB12" → 27 (0-based column of a cell reference). */
function columnIndex(reference: string): number {
  let index = 0;
  for (const letter of reference.replace(/\d+$/, '')) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

/** The first sheet of a workbook, as rows of text cells. Throws if the file is not a workbook. */
export function readXlsx(data: ArrayBuffer | Uint8Array): string[][] {
  const files = unzipSync(data instanceof Uint8Array ? data : new Uint8Array(data));
  const workbook = xml(files, 'xl/workbook.xml');
  const relations = xml(files, 'xl/_rels/workbook.xml.rels');
  const first = workbook ? all(workbook, 'sheet')[0] : undefined;
  if (!first || !relations) throw new Error('Not an Excel workbook');
  const id = first.getAttributeNS(RELATIONSHIPS, 'id');
  const target = all(relations, 'Relationship')
    .find((relation) => relation.getAttribute('Id') === id)
    ?.getAttribute('Target');
  const sheet = target ? xml(files, target.startsWith('/') ? target.slice(1) : `xl/${target}`) : null;
  if (!sheet) throw new Error('Not an Excel workbook');
  const strings = all(xml(files, 'xl/sharedStrings.xml') ?? sheet, 'si').map(itemText);

  const rows: string[][] = [];
  for (const [index, row] of all(sheet, 'row').entries()) {
    const number = Number(row.getAttribute('r') ?? index + 1) - 1;
    const cells: string[] = [];
    for (const [i, cell] of all(row, 'c').entries()) {
      const reference = cell.getAttribute('r');
      const column = reference ? columnIndex(reference) : i;
      const type = cell.getAttribute('t');
      const value = all(cell, 'v')[0]?.textContent ?? '';
      const text =
        type === 's'
          ? (strings[Number(value)] ?? '')
          : type === 'inlineStr'
            ? itemText(all(cell, 'is')[0] ?? cell)
            : type === 'b'
              ? value === '1'
                ? 'TRUE'
                : 'FALSE'
              : value;
      while (cells.length < column) cells.push('');
      cells[column] = text;
    }
    while (rows.length < number) rows.push([]);
    rows[number] = cells;
  }
  return rows;
}

export interface SheetData {
  name: string;
  rows: readonly (readonly string[])[];
  /** Column widths in characters. */
  widths?: readonly number[];
  /** Columns (0-based) whose cells below the header are numbers, written so a spreadsheet can sum them. */
  numberColumns?: readonly number[];
}

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

const NUMBER = /^-?\d+(\.\d+)?$/;

/** "A".."Z", "AA".. for a 0-based column. */
function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/**
 * A workbook of text cells. Every cell is formatted as text, so a code or barcode typed in later keeps its
 * leading zeros; the first row is bold and stays in view. Number columns (reports) hold numbers instead.
 */
export function writeXlsx(sheets: readonly SheetData[]): Uint8Array {
  const sheetXml = (sheet: SheetData) => {
    const width = Math.max(...sheet.rows.map((row) => row.length), sheet.widths?.length ?? 0, 1);
    const cols = Array.from(
      { length: width },
      (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${sheet.widths?.[i] ?? 18}" style="1" customWidth="1"/>`,
    ).join('');
    const rows = sheet.rows
      .map(
        (row, r) =>
          `<row r="${r + 1}">${row
            .map((text, c) =>
              r > 0 && NUMBER.test(text) && sheet.numberColumns?.includes(c)
                ? `<c r="${columnName(c)}${r + 1}" s="0"><v>${text}</v></c>`
                : `<c r="${columnName(c)}${r + 1}" s="${r === 0 ? 2 : 1}" t="inlineStr"><is><t xml:space="preserve">${escape(text)}</t></is></c>`,
            )
            .join('')}</row>`,
      )
      .join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${rows}</sheetData></worksheet>`;
  };
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join('')}</Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="${MAIN}" xmlns:r="${RELATIONSHIPS}"><sheets>${sheets
      .map((sheet, i) => `<sheet name="${escape(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join(
        '',
      )}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
  };
  sheets.forEach((sheet, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(sheet));
  });
  return zipSync(files);
}
