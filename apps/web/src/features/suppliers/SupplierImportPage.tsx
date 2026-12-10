import {
  SUPPLIER_IMPORT_COLUMNS,
  SUPPLIER_IMPORT_REQUIRED,
  supplierRowsFromTable,
  type SupplierImportColumn,
  type SupplierImportReport,
  type SupplierImportResult,
} from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { ImportWizard } from '../../components/imports/ImportWizard.js';
import { useCheckSupplierImport, useImportSuppliers } from './queries.js';

/** Supplier import (#50, G31): the supplier list a pharmacy keeps, from CSV or Excel, checked and imported as a whole. */
export function SupplierImportPage() {
  const { t } = useTranslation();
  const check = useCheckSupplierImport();
  const save = useImportSuppliers();
  return (
    <ImportWizard<SupplierImportColumn, SupplierImportReport, SupplierImportResult>
      texts="supplierImports"
      backTo="/suppliers"
      template={{
        sheet: 'Suppliers',
        columns: SUPPLIER_IMPORT_COLUMNS,
        required: SUPPLIER_IMPORT_REQUIRED,
        helpKey: 'supplierImports.help',
      }}
      readTable={supplierRowsFromTable}
      check={(request) => check.mutateAsync(request)}
      save={({ fileName, rows }) => save.mutateAsync({ fileName, rows })}
      done={(result) => <p>{t('supplierImports.done', { count: result.imported })}</p>}
    />
  );
}
