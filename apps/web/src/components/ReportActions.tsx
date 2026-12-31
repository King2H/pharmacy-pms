import { Download, Printer } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { writeCsv } from '../lib/csv.js';
import { errorMessage } from '../lib/errors.js';
import { writeXlsx, type SheetData } from '../lib/xlsx.js';
import { download } from './imports/importFile.js';
import { Button, Notice } from './ui/index.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Every report's way out (#140): Excel and CSV of what the report shows, and the browser's print, whose print
 * layout also saves as PDF. `sheet` is built only when asked for, so a report can first read the pages the screen
 * does not show.
 */
export function ReportActions({
  file,
  sheet,
  disabled = false,
}: {
  /** The file name, without its extension. */
  file: string;
  sheet: () => SheetData | Promise<SheetData>;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const save = async (format: 'xlsx' | 'csv') => {
    setBusy(true);
    setError(null);
    try {
      const data = await sheet();
      if (format === 'csv') download(`${file}.csv`, writeCsv(data.rows), 'text/csv;charset=utf-8');
      else download(`${file}.xlsx`, writeXlsx([data]), XLSX);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mb-4 print:hidden">
      <div className="flex flex-wrap items-center gap-2">
        <Button icon={Download} disabled={disabled || busy} onClick={() => void save('xlsx')}>
          {t('report.export')}
        </Button>
        <Button icon={Download} disabled={disabled || busy} onClick={() => void save('csv')}>
          {t('report.exportCsv')}
        </Button>
        <Button icon={Printer} onClick={() => window.print()}>
          {t('report.print')}
        </Button>
      </div>
      {error !== null && (
        <div className="mt-4">
          <Notice tone="critical">{errorMessage(t, error)}</Notice>
        </div>
      )}
    </div>
  );
}

/** Every page of a paged list, for an export of all it finds (at most 200 to a page). */
export async function allPages<T>(read: (page: number) => Promise<{ items: T[]; total: number }>): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; ; page += 1) {
    const found = await read(page);
    items.push(...found.items);
    if (found.items.length === 0 || items.length >= found.total) return items;
  }
}
