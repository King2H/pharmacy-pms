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
          <div className="mb-4 flex flex-col gap-3">
            <h2 id="import-new" className="m-0 text-section font-semibold text-text">
              {t('imports.toCreate')}
            </h2>
            {generics.length > 0 && (
              <div>
                <h3 className="mt-0 mb-1 text-body font-semibold text-text">
                  {t('imports.newGenerics', { count: generics.length })}
                </h3>
                <p className="m-0 text-body text-text">{generics.join(', ')}</p>
              </div>
            )}
            {manufacturers.length > 0 && (
              <div>
                <h3 className="mt-0 mb-1 text-body font-semibold text-text">
                  {t('imports.newManufacturers', { count: manufacturers.length })}
                </h3>
                <p className="m-0 text-body text-text">{manufacturers.join(', ')}</p>
              </div>
            )}
          </div>
        )
      }
      done={(result) => (
        <div className="flex flex-col gap-1">
          <p className="m-0">{t('imports.done', { count: result.imported })}</p>
          {result.createdGenerics + result.createdManufacturers > 0 && (
            <p className="m-0">
              {t('imports.doneCreated', {
                generics: result.createdGenerics,
                manufacturers: result.createdManufacturers,
              })}
            </p>
          )}
          <p className="m-0 text-text-muted">{t('imports.doneNext')}</p>
        </div>
      )}
    />
  );
}
