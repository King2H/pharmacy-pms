import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { useRoles, useUsers } from './queries.js';

/** The organization's users (read-only for now; creating and editing them comes with the admin screens). */
export function UsersPage() {
  const { t, i18n } = useTranslation();
  const users = useUsers();
  const roles = useRoles();
  const roleName = (id: string) => {
    const role = roles.data?.find((r) => r.id === id);
    if (!role) return '';
    return i18n.language === 'am' ? role.nameAm : role.nameEn;
  };
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('admin.usersTitle')}</h1>
      <QueryState query={users}>
        {(list) => (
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
                  <td>{user.username}</td>
                  <td>{user.fullName}</td>
                  <td>{user.roleIds.map(roleName).filter(Boolean).join(', ') || t('common.none')}</td>
                  <td>{user.isActive ? t('common.yes') : t('common.no')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>
    </section>
  );
}
