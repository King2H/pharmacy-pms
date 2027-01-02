import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button.js';
import { Select } from './controls.js';

/** The page sizes a user can choose on a list (#222). The API allows more (200), which exports use. */
export const PAGE_SIZES = [10, 20, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

/** A page size read from the address or a form: one of `PAGE_SIZES`, else the list's default. */
export function pageSizeOf(value: string | null | undefined, fallback: PageSize): PageSize {
  return PAGE_SIZES.find((size) => String(size) === value) ?? fallback;
}

/**
 * Which records of a list are shown, previous and next page, and how many a page holds. The line saying which
 * records are shown is printed with the page; the controls are not. The size choice appears once there is more than
 * the smallest page, so a list never hides records behind a size it can't leave.
 */
export function Pager({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  /** Leave out where the list's size is fixed. */
  onPageSize?: (size: PageSize) => void;
}) {
  const { t } = useTranslation();
  const sizeId = useId();
  // An empty list still says so ("0–0 of 0"): a register has no other line for it.
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return (
    <div className="my-3 flex flex-wrap items-center gap-x-4 gap-y-2 print:my-4">
      <p role="status" className="m-0 text-body text-text">
        {t('paging.showing', { first, last, total })}
      </p>
      {total > pageSize && (
        <nav className="flex flex-wrap items-center gap-2 print:hidden" aria-label={t('paging.pages')}>
          <Button disabled={page <= 1} onClick={() => onPage(page - 1)}>
            {t('paging.previous')}
          </Button>
          <Button disabled={last >= total} onClick={() => onPage(page + 1)}>
            {t('paging.next')}
          </Button>
        </nav>
      )}
      {onPageSize && total > PAGE_SIZES[0] && (
        <div className="flex items-center gap-2 print:hidden">
          <label htmlFor={sizeId} className="text-small font-medium whitespace-nowrap text-text">
            {t('paging.rowsPerPage')}
          </label>
          <div className="w-24">
            <Select
              id={sizeId}
              value={String(pageSize)}
              onChange={(event) => onPageSize(pageSizeOf(event.target.value, PAGE_SIZES[0]))}
            >
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </Select>
          </div>
        </div>
      )}
    </div>
  );
}
