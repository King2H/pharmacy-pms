import {
  MAX_IMPORT_ROWS,
  importRowsFromTable,
  type ImportTable,
  type ProductImportReport,
  type ProductImportResult,
} from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { download, readImportFile, templateCsv, templateWorkbook } from './importFile.js';
import { useCheckProductImport, useImportProducts } from './queries.js';

type Stage =
  | { step: 'choose'; problem?: string }
  | { step: 'checking' }
  | { step: 'report'; fileName: string; table: ImportTable; report: ProductImportReport; changed?: boolean }
  | { step: 'done'; result: ProductImportResult };

const NO_NEW_ENTRIES = { generics: [], manufacturers: [] };

/**
 * Product import (#42, FR-PRD-7): choose a CSV or Excel file, review the check of every row, confirm the new
 * generics and manufacturers, then import all rows at once. The file is read in the browser; the API checks the
 * rows (writing nothing) and then imports them in one transaction, checking them again.
 */
export function ProductImportPage() {
  const { t } = useTranslation();
  const check = useCheckProductImport();
  const save = useImportProducts();
  const [stage, setStage] = useState<Stage>({ step: 'choose' });
  const [confirmed, setConfirmed] = useState(false);

  const choose = async (file: File) => {
    setStage({ step: 'checking' });
    setConfirmed(false);
    let table: ImportTable;
    try {
      table = importRowsFromTable(await readImportFile(file));
    } catch {
      setStage({ step: 'choose', problem: t('imports.unreadable') });
      return;
    }
    const problem =
      table.missingColumns.length > 0
        ? t('imports.missingColumns', { columns: table.missingColumns.join(', ') })
        : table.rows.length === 0
          ? t('imports.empty')
          : table.rows.length > MAX_IMPORT_ROWS
            ? t('imports.tooMany', { count: table.rows.length, max: MAX_IMPORT_ROWS })
            : undefined;
    if (problem) {
      setStage({ step: 'choose', problem });
      return;
    }
    try {
      const report = await check.mutateAsync({ fileName: file.name, rows: table.rows, create: NO_NEW_ENTRIES });
      setStage({ step: 'report', fileName: file.name, table, report });
    } catch (error) {
      setStage({ step: 'choose', problem: errorMessage(t, error) });
    }
  };

  const confirm = async (current: Extract<Stage, { step: 'report' }>) => {
    try {
      const result = await save.mutateAsync({
        fileName: current.fileName,
        rows: current.table.rows,
        create: current.report.toCreate,
      });
      setStage({ step: 'done', result });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'IMPORT_NOT_VALID') {
        setConfirmed(false);
        setStage({ ...current, report: error.details.report as ProductImportReport, changed: true });
      }
    }
  };

  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/products">{t('imports.back')}</Link>
      </p>
      <h1 id="page-title">{t('imports.title')}</h1>
      {stage.step === 'done' ? (
        <div className="panel" role="status">
          <p>{t('imports.done', { count: stage.result.imported })}</p>
          {stage.result.createdGenerics + stage.result.createdManufacturers > 0 && (
            <p>
              {t('imports.doneCreated', {
                generics: stage.result.createdGenerics,
                manufacturers: stage.result.createdManufacturers,
              })}
            </p>
          )}
          <p className="muted">{t('imports.doneNext')}</p>
          <Link className="button primary" to="/products">
            {t('imports.toList')}
          </Link>
        </div>
      ) : (
        <>
          <p>{t('imports.intro')}</p>
          <p>
            {t('imports.template')}{' '}
            <button
              type="button"
              className="link"
              onClick={() =>
                download(
                  'products-template.xlsx',
                  templateWorkbook(t),
                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                )
              }
            >
              {t('imports.templateExcel')}
            </button>{' '}
            ·{' '}
            <button
              type="button"
              className="link"
              onClick={() => download('products-template.csv', templateCsv(), 'text/csv;charset=utf-8')}
            >
              {t('imports.templateCsv')}
            </button>
          </p>
          <div className="field">
            <label htmlFor="import-file">{t('imports.file')}</label>
            <input
              id="import-file"
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              aria-describedby="import-file-hint"
              disabled={stage.step === 'checking' || save.isPending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void choose(file);
              }}
            />
            <p id="import-file-hint" className="field-hint">
              {t('imports.fileHint', { max: MAX_IMPORT_ROWS })}
            </p>
          </div>
          {stage.step === 'checking' && <p role="status">{t('imports.reading')}</p>}
          {stage.step === 'choose' && stage.problem && (
            <p role="alert" className="form-error">
              {stage.problem}
            </p>
          )}
          {stage.step === 'report' && (
            <Report
              stage={stage}
              confirmed={confirmed}
              onConfirmed={setConfirmed}
              importing={save.isPending}
              failure={save.isError && !(save.error instanceof ApiError && save.error.code === 'IMPORT_NOT_VALID')}
              failureMessage={errorMessage(t, save.error)}
              onImport={() => void confirm(stage)}
            />
          )}
        </>
      )}
    </section>
  );
}

function Report({
  stage,
  confirmed,
  onConfirmed,
  importing,
  failure,
  failureMessage,
  onImport,
}: {
  stage: Extract<Stage, { step: 'report' }>;
  confirmed: boolean;
  onConfirmed: (value: boolean) => void;
  importing: boolean;
  failure: boolean;
  failureMessage: string;
  onImport: () => void;
}) {
  const { t } = useTranslation();
  const { report, table } = stage;
  const { generics, manufacturers } = report.toCreate;
  const creates = generics.length + manufacturers.length > 0;
  const canImport = report.rowsWithErrors === 0 && (!creates || confirmed) && !importing;
  return (
    <>
      {stage.changed && <p role="alert">{t('imports.changed')}</p>}
      <p role="status">
        {t('imports.summary', {
          rows: report.rows,
          errors: report.rowsWithErrors,
          warnings: report.rowsWithWarnings,
        })}
      </p>
      {table.unknownColumns.length > 0 && (
        <p className="muted">{t('imports.ignoredColumns', { columns: table.unknownColumns.join(', ') })}</p>
      )}
      {report.rowsWithErrors > 0 ? (
        <p role="alert" className="form-error">
          {t('imports.fixErrors')}
        </p>
      ) : (
        <p>{t('imports.ready')}</p>
      )}
      {creates && (
        <section className="panel" aria-labelledby="import-new">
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
          {report.rowsWithErrors === 0 && (
            <label>
              <input type="checkbox" checked={confirmed} onChange={(event) => onConfirmed(event.target.checked)} />{' '}
              {t('imports.confirmCreate')}
            </label>
          )}
        </section>
      )}
      {report.rowsWithErrors === 0 && (
        <p>
          <button type="button" className="primary" disabled={!canImport} onClick={onImport}>
            {importing ? t('imports.importing') : t('imports.import', { count: report.rows })}
          </button>
        </p>
      )}
      {failure && (
        <p role="alert" className="form-error">
          {failureMessage}
        </p>
      )}
      {report.issues.length > 0 && (
        <>
          <h2>{t('imports.issues')}</h2>
          <table>
            <thead>
              <tr>
                <th scope="col">{t('imports.row')}</th>
                <th scope="col">{t('imports.column')}</th>
                <th scope="col">{t('imports.problem')}</th>
              </tr>
            </thead>
            <tbody>
              {report.issues.map((issue, i) => (
                <tr key={i} className={issue.severity}>
                  <td>{issue.row}</td>
                  <td>{issue.column ?? ''}</td>
                  <td>
                    <strong>{t(`imports.severity.${issue.severity}`)}:</strong>{' '}
                    {t(`imports.issue.${issue.code}`, { value: issue.value ?? '' })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {report.moreIssues > 0 && <p className="muted">{t('imports.moreIssues', { count: report.moreIssues })}</p>}
        </>
      )}
    </>
  );
}
