import { AMOUNT_PATTERN, Money, type Role } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { Button, Input, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { errorMessage } from '../../lib/errors.js';
import { useRoles, useUpdateRole } from './queries.js';

export function RolesPage() {
  const { t, i18n } = useTranslation();
  const roles = useRoles();
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('admin.rolesTitle')}</span>} />
        <p className="mt-0 mb-2 text-body text-text-muted">{t('admin.adjustmentLimitExplain')}</p>
        <p className="mt-0 mb-4 text-body text-text-muted">{t('admin.discountLimitExplain')}</p>
        <QueryState query={roles}>
          {(list) => (
            <Table label={t('admin.rolesTitle')}>
              <thead>
                <tr>
                  <Th>{t('admin.code')}</Th>
                  <Th>{t('admin.role')}</Th>
                  <Th>{t('admin.permissions')}</Th>
                  <Th>{t('admin.adjustmentLimit')}</Th>
                  <Th>{t('admin.discountLimit')}</Th>
                  <Th>{t('admin.active')}</Th>
                </tr>
              </thead>
              <tbody>
                {list.map((role) => (
                  <tr key={role.id}>
                    <Td>
                      <code>{role.code}</code>
                    </Td>
                    <Td>{i18n.language === 'am' ? role.nameAm : role.nameEn}</Td>
                    <Td>
                      <span className="break-words">{role.permissions.join(', ')}</span>
                    </Td>
                    <Td>
                      <LimitForm key={role.adjustmentLimit ?? 'none'} role={role} limit="adjustmentLimit" />
                    </Td>
                    <Td>
                      <LimitForm key={role.discountLimitPercent ?? 'none'} role={role} limit="discountLimitPercent" />
                    </Td>
                    <Td>{role.isActive ? t('common.yes') : t('common.no')}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </QueryState>
      </section>
    </PageContainer>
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
      className="m-0 flex flex-wrap items-center gap-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) update.mutate({ [limit]: text === '' ? null : text });
      }}
    >
      <div className="w-32">
        <Input
          inputMode="decimal"
          aria-label={t(rule.label, { role: name })}
          placeholder={t('admin.noLimit')}
          aria-invalid={valid ? undefined : true}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </div>
      <Button type="submit" disabled={!valid || text === stored || update.isPending}>
        {t('common.save')}
      </Button>
      {!valid && <span className="basis-full text-small font-medium text-danger">{t(rule.format)}</span>}
      {update.error && (
        <span role="alert" className="basis-full text-small font-medium text-danger">
          {errorMessage(t, update.error)}
        </span>
      )}
    </form>
  );
}
