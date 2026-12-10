import {
  OPENING_STOCK_COLUMNS,
  OPENING_STOCK_REQUIRED,
  openingStockRowsFromTable,
  type OpeningStock,
  type OpeningStockColumn,
  type OpeningStockReport,
} from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { ImportWizard } from '../../components/imports/ImportWizard.js';
import { useCheckOpeningStock, usePostOpeningStock } from './queries.js';

/**
 * Loading opening stock (#51, G31): the count taken at go-live, from CSV or Excel, checked row by row and posted
 * as one document. Posting cannot be undone, so the user confirms it.
 */
export function OpeningStockImportPage() {
  const { t } = useTranslation();
  const check = useCheckOpeningStock();
  const post = usePostOpeningStock();
  return (
    <ImportWizard<OpeningStockColumn, OpeningStockReport, OpeningStock>
      texts="openingStock"
      backTo="/opening-stock"
      template={{
        sheet: 'Opening stock',
        columns: OPENING_STOCK_COLUMNS,
        required: OPENING_STOCK_REQUIRED,
        helpKey: 'openingStock.help',
      }}
      readTable={openingStockRowsFromTable}
      check={(request) => check.mutateAsync(request)}
      save={({ fileName, rows }) => post.mutateAsync({ fileName, rows })}
      confirmation={(report) => <p>{t('openingStock.confirmIntro', { count: report.rows })}</p>}
      done={(posted) => <p>{t('openingStock.done', { number: posted.number, count: posted.lines })}</p>}
    />
  );
}
