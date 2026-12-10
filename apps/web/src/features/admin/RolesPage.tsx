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
      <QueryState query={roles}>
        {(list) => (
          <table>
            <thead>
              <tr>
                <th scope="col">{t('admin.code')}</th>
                <th scope="col">{t('admin.role')}</th>
                <th scope="col">{t('admin.permissions')}</th>
                <th scope="col">{t('admin.adjustmentLimit')}</th>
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
                    <LimitForm key={role.adjustmentLimit ?? 'none'} role={role} />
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

/** The value at cost of a stock adjustment the role posts without approval (#65); empty is no limit. */
function LimitForm({ role }: { role: Role }) {
  const { t, i18n } = useTranslation();
  const update = useUpdateRole(role.id);
  const stored = role.adjustmentLimit === null ? '' : Money.of(role.adjustmentLimit).toFixed(2);
  const [value, setValue] = useState(stored);
  const text = value.trim();
  const valid = text === '' || (AMOUNT_PATTERN.test(text) && !text.startsWith('-'));
  const name = i18n.language === 'am' ? role.nameAm : role.nameEn;
  return (
    <form
      className="inline-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) update.mutate({ adjustmentLimit: text === '' ? null : text });
      }}
    >
      <input
        inputMode="decimal"
        aria-label={t('admin.adjustmentLimitOf', { role: name })}
        placeholder={t('admin.noLimit')}
        aria-invalid={valid ? undefined : true}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <button type="submit" disabled={!valid || text === stored || update.isPending}>
        {t('common.save')}
      </button>
      {!valid && <span className="form-error">{t('admin.limitFormat')}</span>}
      {update.error && (
        <span role="alert" className="form-error">
          {errorMessage(t, update.error)}
        </span>
      )}
    </form>
  );
}
