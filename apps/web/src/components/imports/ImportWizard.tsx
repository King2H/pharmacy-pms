import { MAX_IMPORT_ROWS, type ImportRow, type ImportTable } from '@pms/shared';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Upload } from 'lucide-react';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import {
  Button,
  ButtonLink,
  Card,
  Checkbox,
  Input,
  Loading,
  Notice,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../ui/index.js';
import { fieldHint, fieldLabel, fieldStack } from '../ui/styles.js';
import { download, readImportFile, templateCsv, templateWorkbook, type ImportTemplate } from './importFile.js';

/** What every import's report has (G31): see `importSummary` in @pms/shared. */
export interface ImportReportBase {
  rows: number;
  rowsWithErrors: number;
  rowsWithWarnings: number;
  issues: { row: number; column: string | null; severity: 'error' | 'warning'; code: string; value: string | null }[];
  moreIssues: number;
}

export interface ImportWizardProps<C extends string, R extends ImportReportBase, Result> {
  /**
   * Where this import's own texts are: title, back, intro, empty, import, changed, done, toList, and issue texts
   * that differ from the shared ones in `imports.issue`. The rest of the screen uses `imports.*`.
   */
  texts: string;
  backTo: string;
  template: ImportTemplate;
  readTable: (cells: string[][]) => ImportTable<C>;
  check: (request: { fileName: string; rows: ImportRow<C>[] }) => Promise<R>;
  save: (request: { fileName: string; rows: ImportRow<C>[]; report: R }) => Promise<Result>;
  /** What the user must confirm before importing (new entries the import will create), or nothing. */
  confirmation?: (report: R) => ReactNode | null;
  /** What was imported, shown when it is done. */
  done: (result: Result) => ReactNode;
}

type Stage<C extends string, R, Result> =
  | { step: 'choose'; problem?: string }
  | { step: 'checking' }
  | { step: 'report'; fileName: string; table: ImportTable<C>; report: R; changed?: boolean }
  | { step: 'done'; result: Result };

/**
 * An import from CSV or Excel (G31): choose a file, review the check of every row, confirm, then import all rows at
 * once. The file is read in the browser; the API checks the rows (writing nothing) and then imports them in one
 * transaction, checking them again. Products and suppliers each configure one.
 */
export function ImportWizard<C extends string, R extends ImportReportBase, Result>({
  texts,
  backTo,
  template,
  readTable,
  check,
  save,
  confirmation,
  done,
}: ImportWizardProps<C, R, Result>) {
  const { t } = useTranslation();
  const [stage, setStage] = useState<Stage<C, R, Result>>({ step: 'choose' });
  const [confirmed, setConfirmed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const choose = async (file: File) => {
    setStage({ step: 'checking' });
    setConfirmed(false);
    setFailure(null);
    let table: ImportTable<C>;
    try {
      table = readTable(await readImportFile(file));
    } catch {
      setStage({ step: 'choose', problem: t('imports.unreadable') });
      return;
    }
    const problem =
      table.missingColumns.length > 0
        ? t('imports.missingColumns', { columns: table.missingColumns.join(', ') })
        : table.rows.length === 0
          ? t(`${texts}.empty`)
          : table.rows.length > MAX_IMPORT_ROWS
            ? t('imports.tooMany', { count: table.rows.length, max: MAX_IMPORT_ROWS })
            : undefined;
    if (problem) {
      setStage({ step: 'choose', problem });
      return;
    }
    try {
      const report = await check({ fileName: file.name, rows: table.rows });
      setStage({ step: 'report', fileName: file.name, table, report });
    } catch (error) {
      setStage({ step: 'choose', problem: errorMessage(t, error) });
    }
  };

  const confirm = async (current: Extract<Stage<C, R, Result>, { step: 'report' }>) => {
    setImporting(true);
    setFailure(null);
    try {
      const result = await save({ fileName: current.fileName, rows: current.table.rows, report: current.report });
      setStage({ step: 'done', result });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'IMPORT_NOT_VALID') {
        setConfirmed(false);
        setStage({ ...current, report: error.details.report as R, changed: true });
      } else setFailure(errorMessage(t, error));
    } finally {
      setImporting(false);
    }
  };

  const fileName = template.sheet.toLowerCase();
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t(`${texts}.title`)}</span>}
          back={{ to: backTo, label: t(`${texts}.back`) }}
        />
        {stage.step === 'done' ? (
          <Notice
            tone="success"
            action={
              <ButtonLink to={backTo} variant="primary">
                {t(`${texts}.toList`)}
              </ButtonLink>
            }
          >
            {done(stage.result)}
          </Notice>
        ) : (
          <>
            <Card className="mb-6">
              <div className="flex flex-col gap-4">
                <p className="m-0 text-body text-text">{t(`${texts}.intro`)}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body text-text">{t('imports.template')}</span>
                  <Button
                    icon={Download}
                    onClick={() =>
                      download(
                        `${fileName}-template.xlsx`,
                        templateWorkbook(t, template),
                        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                      )
                    }
                  >
                    {t('imports.templateExcel')}
                  </Button>
                  <Button
                    icon={Download}
                    onClick={() =>
                      download(`${fileName}-template.csv`, templateCsv(template.columns), 'text/csv;charset=utf-8')
                    }
                  >
                    {t('imports.templateCsv')}
                  </Button>
                </div>
                <div className={fieldStack}>
                  <label htmlFor="import-file" className={fieldLabel}>
                    {t('imports.file')}
                  </label>
                  <Input
                    id="import-file"
                    type="file"
                    accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    aria-describedby="import-file-hint"
                    disabled={stage.step === 'checking' || importing}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (file) void choose(file);
                    }}
                  />
                  <p id="import-file-hint" className={fieldHint}>
                    {t('imports.fileHint', { max: MAX_IMPORT_ROWS })}
                  </p>
                </div>
              </div>
            </Card>
            {stage.step === 'checking' && <Loading label={t('imports.reading')} />}
            {stage.step === 'choose' && stage.problem && (
              <Notice tone="critical">
                <p className="m-0">{stage.problem}</p>
              </Notice>
            )}
            {stage.step === 'report' && (
              <Report
                texts={texts}
                stage={stage}
                toConfirm={confirmation?.(stage.report) ?? null}
                confirmed={confirmed}
                onConfirmed={setConfirmed}
                importing={importing}
                failure={failure}
                onImport={() => void confirm(stage)}
              />
            )}
          </>
        )}
      </section>
    </PageContainer>
  );
}

/** Errors are marked in red; warnings stay in the text colour, so the two differ in more than colour (the word). */
const severityText = { error: 'font-semibold text-danger', warning: 'font-semibold text-text' } as const;

function Report<C extends string>({
  texts,
  stage,
  toConfirm,
  confirmed,
  onConfirmed,
  importing,
  failure,
  onImport,
}: {
  texts: string;
  stage: { table: ImportTable<C>; report: ImportReportBase; changed?: boolean };
  toConfirm: ReactNode | null;
  confirmed: boolean;
  onConfirmed: (value: boolean) => void;
  importing: boolean;
  failure: string | null;
  onImport: () => void;
}) {
  const { t } = useTranslation();
  const { report, table } = stage;
  const canImport = report.rowsWithErrors === 0 && (toConfirm === null || confirmed) && !importing;
  return (
    <>
      {stage.changed && (
        <Notice tone="critical">
          <p className="m-0">{t(`${texts}.changed`)}</p>
        </Notice>
      )}
      <Notice tone={report.rowsWithErrors > 0 ? 'warning' : 'info'}>
        <p className="m-0">
          {t('imports.summary', {
            rows: report.rows,
            errors: report.rowsWithErrors,
            warnings: report.rowsWithWarnings,
          })}
        </p>
        {table.unknownColumns.length > 0 && (
          <p className="mt-1 mb-0 text-small text-text-muted">
            {t('imports.ignoredColumns', { columns: table.unknownColumns.join(', ') })}
          </p>
        )}
      </Notice>
      {report.rowsWithErrors > 0 ? (
        <Notice tone="critical">
          <p className="m-0">{t('imports.fixErrors')}</p>
        </Notice>
      ) : (
        <p className="mt-0 mb-4 text-body text-text">{t('imports.ready')}</p>
      )}
      {toConfirm !== null && (
        <section
          className="mb-6 rounded-lg border border-border bg-surface p-4 shadow-card sm:p-6"
          aria-labelledby="import-new"
        >
          {toConfirm}
          {report.rowsWithErrors === 0 && (
            <Checkbox
              label={t(`${texts}.confirmCreate`)}
              checked={confirmed}
              onChange={(event) => onConfirmed(event.target.checked)}
            />
          )}
        </section>
      )}
      {report.rowsWithErrors === 0 && (
        <div className="mb-6">
          <Button variant="primary" icon={Upload} disabled={!canImport} onClick={onImport}>
            {importing ? t('imports.importing') : t(`${texts}.import`, { count: report.rows })}
          </Button>
        </div>
      )}
      {failure && (
        <Notice tone="critical">
          <p className="m-0">{failure}</p>
        </Notice>
      )}
      {report.issues.length > 0 && (
        <Table caption={t('imports.issues')}>
          <thead>
            <tr>
              <Th>{t('imports.row')}</Th>
              <Th>{t('imports.column')}</Th>
              <Th>{t('imports.problem')}</Th>
            </tr>
          </thead>
          <tbody>
            {report.issues.map((issue, i) => (
              <tr key={i}>
                <Td numeric>{issue.row}</Td>
                <Td>{issue.column ?? ''}</Td>
                <Td>
                  <strong className={severityText[issue.severity]}>{t(`imports.severity.${issue.severity}`)}:</strong>{' '}
                  {t([`${texts}.issue.${issue.code}`, `imports.issue.${issue.code}`], { value: issue.value ?? '' })}
                </Td>
              </tr>
            ))}
          </tbody>
          {report.moreIssues > 0 && (
            <tfoot>
              <tr>
                <Td colSpan={3}>
                  <span className="text-small text-text-muted">
                    {t('imports.moreIssues', { count: report.moreIssues })}
                  </span>
                </Td>
              </tr>
            </tfoot>
          )}
        </Table>
      )}
    </>
  );
}
