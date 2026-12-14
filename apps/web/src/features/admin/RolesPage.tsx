import { AMOUNT_PATTERN, Money, type Role } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { errorMessage } from '../../lib/errors.js';
import { useRoles, useUpdateRole } from './queries.js';

export function RolesPage() {
  const { t, i18n } = useTranslation();
  const roles = useRoles();
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('admin.rolesTitle')}</h1>
      <p className="muted">{t('admin.adjustmentLimitExplain')}</p>
      <p className="muted">{t('admin.discountLimitExplain')}</p>
      <QueryState query={roles}>
        {(list) => (
          <table>
            <thead>
              <tr>
                <th scope="col">{t('admin.code')}</th>
                <th scope="col">{t('admin.role')}</th>
                <th scope="col">{t('admin.permissions')}</th>
                <th scope="col">{t('admin.adjustmentLimit')}</th>
                <th scope="col">{t('admin.discountLimit')}</th>
                <th scope="col">{t('admin.active')}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((role) => (
                <tr key={role.id}>
                  <td>
                    <code>{role.code}</code>
                  </td>
                  <td>{i18n.language === 'am' ? role.nameAm : role.nameEn}</td>
                  <td className="wrap">{role.permissions.join(', ')}</td>
                  <td>
                    <LimitForm key={role.adjustmentLimit ?? 'none'} role={role} limit="adjustmentLimit" />
                  </td>
                  <td>
                    <LimitForm key={role.discountLimitPercent ?? 'none'} role={role} limit="discountLimitPercent" />
                  </td>
                  <td>{role.isActive ? t('common.yes') : t('common.no')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>
    </section>
  );
}

const PERCENT_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;

const LIMITS = {
  adjustmentLimit: {
    label: 'admin.adjustmentLimitOf',
    format: 'admin.limitFormat',
    valid: (text: string) => AMOUNT_PATTERN.test(text) && !text.startsWith('-'),
  },
  discountLimitPercent: {
    label: 'admin.discountLimitOf',
    format: 'admin.percentFormat',
    valid: (text: string) => PERCENT_PATTERN.test(text) && !Money.of(text).greaterThan(Money.of('100')),
  },
} as const;

/**
 * A limit of the role, empty for none: the value at cost of a stock adjustment it posts without approval (#65), or the
 * share of a line's price it takes off at the counter without approval (#89).
 */
function LimitForm({ role, limit }: { role: Role; limit: keyof typeof LIMITS }) {
  const { t, i18n } = useTranslation();
  const update = useUpdateRole(role.id);
  const rule = LIMITS[limit];
  const current = role[limit];
  const stored = current === null ? '' : Money.of(current).toFixed(2);
  const [value, setValue] = useState(stored);
  const text = value.trim();
  const valid = text === '' || rule.valid(text);
  const name = i18n.language === 'am' ? role.nameAm : role.nameEn;
  return (
    <form
      className="inline-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) update.mutate({ [limit]: text === '' ? null : text });
      }}
    >
      <input
        inputMode="decimal"
        aria-label={t(rule.label, { role: name })}
        placeholder={t('admin.noLimit')}
        aria-invalid={valid ? undefined : true}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <button type="submit" disabled={!valid || text === stored || update.isPending}>
        {t('common.save')}
      </button>
      {!valid && <span className="form-error">{t(rule.format)}</span>}
      {update.error && (
        <span role="alert" className="form-error">
          {errorMessage(t, update.error)}
        </span>
      )}
    </form>
  );
}
