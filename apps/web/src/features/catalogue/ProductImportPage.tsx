import {
  PRODUCT_IMPORT_COLUMNS,
  PRODUCT_IMPORT_REQUIRED,
  importRowsFromTable,
  type ProductImportReport,
  type ProductImportResult,
} from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { ImportWizard } from '../../components/imports/ImportWizard.js';
import { useCheckProductImport, useImportProducts } from './queries.js';

const NO_NEW_ENTRIES = { generics: [], manufacturers: [] };

/**
 * Product import (#42, FR-PRD-7). New generics and manufacturers the file names are listed by the check and
 * created only once the user confirms them.
 */
export function ProductImportPage() {
  const { t } = useTranslation();
  const check = useCheckProductImport();
  const save = useImportProducts();
  return (
    <ImportWizard<(typeof PRODUCT_IMPORT_COLUMNS)[number], ProductImportReport, ProductImportResult>
      texts="imports"
      backTo="/products"
      template={{
        sheet: 'Products',
        columns: PRODUCT_IMPORT_COLUMNS,
        required: PRODUCT_IMPORT_REQUIRED,
        helpKey: 'imports.help.columns',
      }}
      readTable={importRowsFromTable}
      check={({ fileName, rows }) => check.mutateAsync({ fileName, rows, create: NO_NEW_ENTRIES })}
      save={({ fileName, rows, report }) => save.mutateAsync({ fileName, rows, create: report.toCreate })}
      confirmation={({ toCreate: { generics, manufacturers } }) =>
        generics.length + manufacturers.length === 0 ? null : (
          <>
            <h2 id="import-new">{t('imports.toCreate')}</h2>
            {generics.length > 0 && (
              <>
                <h3>{t('imports.newGenerics', { count: generics.length })}</h3>
                <p>{generics.join(', ')}</p>
              </>
            )}
            {manufacturers.length > 0 && (
              <>
                <h3>{t('imports.newManufacturers', { count: manufacturers.length })}</h3>
                <p>{manufacturers.join(', ')}</p>
              </>
            )}
          </>
        )
      }
      done={(result) => (
        <>
          <p>{t('imports.done', { count: result.imported })}</p>
          {result.createdGenerics + result.createdManufacturers > 0 && (
            <p>
              {t('imports.doneCreated', {
                generics: result.createdGenerics,
                manufacturers: result.createdManufacturers,
              })}
            </p>
          )}
          <p className="muted">{t('imports.doneNext')}</p>
        </>
      )}
    />
  );
}
