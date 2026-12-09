import type { MarkupCap } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { localName } from '../catalogue/labels.js';
import { useMarkupCaps, useSetMarkupCap } from './queries.js';

const PERCENT = /^\d{1,5}(\.\d{1,2})?$/;

/** Maximum markup over cost per product category (R11), for those who set prices. */
export function MarkupCapsPage() {
  const { t } = useTranslation();
  const caps = useMarkupCaps();
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('markupCaps.title')}</h1>
      <p className="field-hint">{t('markupCaps.intro')}</p>
      <QueryState query={caps}>
        {({ mode, caps: list }) => (
          <>
            <p>{t(`markupCaps.mode.${mode}`)}</p>
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('products.category')}</th>
                  <th scope="col">{t('markupCaps.cap')}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((cap) => (
                  <CapRow key={cap.categoryId} cap={cap} />
                ))}
              </tbody>
            </table>
          </>
        )}
      </QueryState>
    </section>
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
      <th scope="row">
        {name}
        {!cap.isActive && <span className="muted"> ({t('products.inactive')})</span>}
      </th>
      <td>
        <form
          className="inline-form"
          onSubmit={(event) => {
            event.preventDefault();
            const text = value.trim();
            const ok = text === '' || (PERCENT.test(text) && Number(text) <= 10000);
            setProblem(ok ? undefined : t('markupCaps.hint'));
            if (ok) save.mutate({ categoryId: cap.categoryId, body: { maxMarkupPercent: text === '' ? null : text } });
          }}
        >
          <input
            aria-label={t('markupCaps.capFor', { category: name })}
            inputMode="decimal"
            placeholder={t('markupCaps.none')}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />{' '}
          %
          <button type="submit" disabled={save.isPending}>
            {t('common.save')}
          </button>
          {save.isSuccess && <span role="status"> {t('markupCaps.saved')}</span>}
          {(problem ?? save.error) && (
            <p className="field-error">
              {problem ?? fieldIssue(save.error, 'maxMarkupPercent')?.message ?? errorMessage(t, save.error)}
            </p>
          )}
        </form>
      </td>
    </tr>
  );
}
