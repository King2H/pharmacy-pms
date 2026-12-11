import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { useRoles, useUsers } from './queries.js';

/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;

/**
 * `/users` (users.manage, #100): found by part of the username or full name; each opens its own page to change
 * roles, deactivate or reset the password. The search is kept in the address, so Back returns to it.
 */
export function UsersPage() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const [searchText, setSearchText] = useState(search);
  const users = useUsers(search);
  const roles = useRoles();
  const roleName = (id: string) => {
    const role = roles.data?.find((r) => r.id === id);
    if (!role) return '';
    return i18n.language === 'am' ? role.nameAm : role.nameEn;
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = searchText.trim();
      if (trimmed !== search) setParams(trimmed ? { q: trimmed } : {}, { replace: true });
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  });

  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('admin.usersTitle')}</h1>
        <Link className="button primary" to="/users/new">
          {t('users.add')}
        </Link>
      </div>
      <div className="filters" role="search" aria-label={t('users.filters')}>
        <div className="field">
          <label htmlFor="user-search">{t('users.search')}</label>
          <input
            id="user-search"
            type="search"
            autoFocus
            autoComplete="off"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
      </div>
      <QueryState query={users}>
        {(list) =>
          list.length === 0 ? (
            <p role="status">{t('users.none')}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('auth.username')}</th>
                  <th scope="col">{t('admin.fullName')}</th>
                  <th scope="col">{t('admin.roles')}</th>
                  <th scope="col">{t('admin.active')}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <Link to={`/users/${user.id}`}>{user.username}</Link>
                    </td>
                    <td>{user.fullName}</td>
                    <td>{user.roleIds.map(roleName).filter(Boolean).join(', ') || t('common.none')}</td>
                    <td>
                      {user.isActive ? t('common.yes') : t('common.no')}{' '}
                      {user.lockedUntil && <span className="badge urgent">{t('users.locked')}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        }
      </QueryState>
    </section>
  );
}
