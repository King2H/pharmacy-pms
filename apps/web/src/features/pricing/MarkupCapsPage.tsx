import type { MarkupCap } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { Button, Input, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { fieldError } from '../../components/ui/styles.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { localName } from '../catalogue/index.js';
import { useMarkupCaps, useSetMarkupCap } from './queries.js';

const PERCENT = /^\d{1,5}(\.\d{1,2})?$/;

/** Maximum markup over cost per product category (R11), for those who set prices. */
export function MarkupCapsPage() {
  const { t } = useTranslation();
  const caps = useMarkupCaps();
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('markupCaps.title')}</span>} description={t('markupCaps.intro')} />
        <QueryState query={caps}>
          {({ mode, caps: list }) => (
            <>
              <p className="mt-0 mb-4 text-body text-text">{t(`markupCaps.mode.${mode}`)}</p>
              <Table label={t('markupCaps.title')}>
                <thead>
                  <tr>
                    <Th>{t('products.category')}</Th>
                    <Th>{t('markupCaps.cap')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((cap) => (
                    <CapRow key={cap.categoryId} cap={cap} />
                  ))}
                </tbody>
              </Table>
            </>
          )}
        </QueryState>
      </section>
    </PageContainer>
  );
}

function CapRow({ cap }: { cap: MarkupCap }) {
  const { t, i18n } = useTranslation();
  const save = useSetMarkupCap();
  const [value, setValue] = useState(cap.maxMarkupPercent === null ? '' : String(Number(cap.maxMarkupPercent)));
  const [problem, setProblem] = useState<string>();
  const name = localName(cap, i18n.language);
  return (
    <tr>
      <Th scope="row">
        {name}
        {!cap.isActive && <span className="text-text-muted"> ({t('products.inactive')})</span>}
      </Th>
      <Td>
        <form
          className="m-0 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const text = value.trim();
            const ok = text === '' || (PERCENT.test(text) && Number(text) <= 10000);
            setProblem(ok ? undefined : t('markupCaps.hint'));
            if (ok) save.mutate({ categoryId: cap.categoryId, body: { maxMarkupPercent: text === '' ? null : text } });
          }}
        >
          <div className="w-28">
            <Input
              aria-label={t('markupCaps.capFor', { category: name })}
              inputMode="decimal"
              placeholder={t('markupCaps.none')}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </div>
          <span className="text-body text-text">%</span>
          <Button type="submit" disabled={save.isPending}>
            {t('common.save')}
          </Button>
          {save.isSuccess && (
            <span role="status" className="text-body text-text">
              {t('markupCaps.saved')}
            </span>
          )}
          {(problem ?? save.error) && (
            <p className={`${fieldError} basis-full`}>
              {problem ?? fieldIssue(save.error, 'maxMarkupPercent')?.message ?? errorMessage(t, save.error)}
            </p>
          )}
        </form>
      </Td>
    </tr>
  );
}
