import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import {
  Badge,
  ButtonLink,
  FilterBar,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { fieldLabel, fieldStack, textLink } from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('admin.usersTitle')}</span>}
          actions={
            <ButtonLink variant="primary" to="/users/new">
              {t('users.add')}
            </ButtonLink>
          }
        />
        <FilterBar role="search" label={t('users.filters')}>
          <div className={fieldStack}>
            <label htmlFor="user-search" className={fieldLabel}>
              {t('users.search')}
            </label>
            <Input
              id="user-search"
              type="search"
              autoFocus
              autoComplete="off"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
            />
          </div>
        </FilterBar>
        <QueryState query={users}>
          {(list) =>
            list.length === 0 ? (
              <p role="status" className="mt-0 mb-4 text-body text-text-muted">
                {t('users.none')}
              </p>
            ) : (
              <Table label={t('admin.usersTitle')}>
                <thead>
                  <tr>
                    <Th>{t('auth.username')}</Th>
                    <Th>{t('admin.fullName')}</Th>
                    <Th>{t('admin.roles')}</Th>
                    <Th>{t('admin.active')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((user) => (
                    <tr key={user.id}>
                      <Td>
                        <Link to={`/users/${user.id}`} className={textLink}>
                          {user.username}
                        </Link>
                      </Td>
                      <Td>{user.fullName}</Td>
                      <Td>{user.roleIds.map(roleName).filter(Boolean).join(', ') || t('common.none')}</Td>
                      <Td>
                        {user.isActive ? t('common.yes') : t('common.no')}{' '}
                        {user.lockedUntil && <Badge tone="danger">{t('users.locked')}</Badge>}
                      </Td>
                    </tr>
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
