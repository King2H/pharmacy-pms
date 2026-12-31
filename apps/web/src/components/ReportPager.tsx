import { useTranslation } from 'react-i18next';
import { Button } from './ui/index.js';

/** The pages of a report row's documents: shown only when there is more than one page. */
export function ReportPager({
  page,
  total,
  pageSize,
  onPage,
}: {
  page: number;
  total: number;
  pageSize: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  if (total <= pageSize) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <Button disabled={page === 1} onClick={() => onPage(page - 1)}>
        {t('pnl.previousPage')}
      </Button>
      <span>{t('pnl.pageOf', { page, pages: Math.ceil(total / pageSize) })}</span>
      <Button disabled={page * pageSize >= total} onClick={() => onPage(page + 1)}>
        {t('pnl.nextPage')}
      </Button>
    </div>
  );
}
