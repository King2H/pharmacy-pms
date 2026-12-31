import { Download, Printer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/index.js';

/** A report's export and print, in its page header once there is a report to export. */
export function ReportButtons({
  exportTo,
  csv = true,
}: {
  exportTo: (format: 'xlsx' | 'csv') => void;
  /** False when the report is exported to Excel only (the P&L statement). */
  csv?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <Button icon={Download} onClick={() => exportTo('xlsx')}>
        {t('report.export')}
      </Button>
      {csv && (
        <Button icon={Download} onClick={() => exportTo('csv')}>
          {t('report.exportCsv')}
        </Button>
      )}
      <Button icon={Printer} onClick={() => window.print()}>
        {t('report.print')}
      </Button>
    </div>
  );
}
