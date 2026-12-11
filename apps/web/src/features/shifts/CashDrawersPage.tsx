import type { CashDrawer } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { useCreateDrawer, useDrawers, useUpdateDrawer } from './queries.js';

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
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('shifts.drawersTitle')}</h1>
      <p>{t('shifts.drawersIntro')}</p>
      <form
        className="filters"
        noValidate
        aria-label={t('shifts.addDrawer')}
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) create.mutate({ name: name.trim() }, { onSuccess: () => setName('') });
        }}
      >
        <div className="field">
          <label htmlFor="new-drawer">{t('shifts.drawerName')}</label>
          <input
            id="new-drawer"
            autoComplete="off"
            maxLength={60}
            value={name}
            aria-invalid={taken ? true : undefined}
            onChange={(event) => setName(event.target.value)}
          />
          {taken && <p className="field-error">{t('shifts.drawerTaken')}</p>}
        </div>
        <button type="submit" className="primary" disabled={create.isPending}>
          {t('shifts.addDrawer')}
        </button>
      </form>
      {create.error && !taken && (
        <p role="alert" className="form-error">
          {errorMessage(t, create.error)}
        </p>
      )}
      <QueryState query={drawers}>
        {({ drawers: list }) =>
          list.length === 0 ? (
            <p role="status">{t('shifts.noDrawersYet')}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('shifts.drawerName')}</th>
                  <th scope="col">{t('admin.active')}</th>
                  <th scope="col">
                    <span className="visually-hidden">{t('shifts.switch')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((drawer) => (
                  <DrawerRow key={drawer.id} drawer={drawer} />
                ))}
              </tbody>
            </table>
          )
        }
      </QueryState>
    </section>
  );
}

function DrawerRow({ drawer }: { drawer: CashDrawer }) {
  const { t } = useTranslation();
  const update = useUpdateDrawer();
  const problem = fieldIssue(update.error, 'isActive')?.message ?? (update.error && errorMessage(t, update.error));
  return (
    <tr>
      <td>{drawer.name}</td>
      <td>{drawer.isActive ? t('common.yes') : t('common.no')}</td>
      <td>
        <button
          type="button"
          disabled={update.isPending}
          onClick={() => update.mutate({ id: drawer.id, body: { isActive: !drawer.isActive } })}
        >
          {drawer.isActive ? t('shifts.switchOff', { name: drawer.name }) : t('shifts.switchOn', { name: drawer.name })}
        </button>
        {problem && (
          <p role="alert" className="field-error">
            {problem}
          </p>
        )}
      </td>
    </tr>
  );
}
