import type { CashDrawer } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { useCreateDrawer, useDrawers, useUpdateDrawer } from './queries.js';
import { Button, Input, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { fieldError, fieldLabel, fieldStack, formAlert, formPanel } from '../../components/ui/styles.js';

/**
 * `/cash-drawers` (day.close): the branch's tills. A branch has a handful, so they are listed whole. A drawer is
 * renamed or switched off, never deleted, and stays on while a shift is open on it.
 */
export function CashDrawersPage() {
  const { t } = useTranslation();
  const drawers = useDrawers();
  const create = useCreateDrawer();
  const [name, setName] = useState('');
  const taken = create.error instanceof ApiError && create.error.code === 'ALREADY_EXISTS';
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('shifts.drawersTitle')}</span>}
          description={t('shifts.drawersIntro')}
        />
        <form
          className={`${formPanel} flex max-w-2xl flex-wrap items-start gap-3`}
          noValidate
          aria-label={t('shifts.addDrawer')}
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) create.mutate({ name: name.trim() }, { onSuccess: () => setName('') });
          }}
        >
          <div className={`${fieldStack} min-w-0 grow basis-60`}>
            <label htmlFor="new-drawer" className={fieldLabel}>
              {t('shifts.drawerName')}
            </label>
            <Input
              id="new-drawer"
              autoComplete="off"
              maxLength={60}
              value={name}
              aria-invalid={taken ? true : undefined}
              onChange={(event) => setName(event.target.value)}
            />
            {taken && <p className={`${fieldError} m-0`}>{t('shifts.drawerTaken')}</p>}
          </div>
          <div className="pt-7">
            <Button type="submit" variant="primary" disabled={create.isPending}>
              {t('shifts.addDrawer')}
            </Button>
          </div>
        </form>
        {create.error && !taken && (
          <p role="alert" className={formAlert}>
            {errorMessage(t, create.error)}
          </p>
        )}
        <QueryState query={drawers}>
          {({ drawers: list }) =>
            list.length === 0 ? (
              <p role="status" className="mt-0 mb-4 text-body text-text-muted">
                {t('shifts.noDrawersYet')}
              </p>
            ) : (
              <Table label={t('shifts.drawersTitle')}>
                <thead>
                  <tr>
                    <Th>{t('shifts.drawerName')}</Th>
                    <Th>{t('admin.active')}</Th>
                    <Th>
                      <span className="visually-hidden">{t('shifts.switch')}</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((drawer) => (
                    <DrawerRow key={drawer.id} drawer={drawer} />
                  ))}
                </tbody>
              </Table>
            )
          }
        </QueryState>
      </section>
    </PageContainer>
  );
}

function DrawerRow({ drawer }: { drawer: CashDrawer }) {
  const { t } = useTranslation();
  const update = useUpdateDrawer();
  const problem = fieldIssue(update.error, 'isActive')?.message ?? (update.error && errorMessage(t, update.error));
  return (
    <tr>
      <Td>{drawer.name}</Td>
      <Td>{drawer.isActive ? t('common.yes') : t('common.no')}</Td>
      <Td>
        <Button
          disabled={update.isPending}
          onClick={() => update.mutate({ id: drawer.id, body: { isActive: !drawer.isActive } })}
        >
          {drawer.isActive ? t('shifts.switchOff', { name: drawer.name }) : t('shifts.switchOn', { name: drawer.name })}
        </Button>
        {problem && (
          <p role="alert" className={`${fieldError} mt-1 mb-0`}>
            {problem}
          </p>
        )}
      </Td>
    </tr>
  );
}
