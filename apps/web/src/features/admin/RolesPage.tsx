import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { useRoles } from './queries.js';

export function RolesPage() {
  const { t, i18n } = useTranslation();
  const roles = useRoles();
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('admin.rolesTitle')}</h1>
      <QueryState query={roles}>
        {(list) => (
          <table>
            <thead>
              <tr>
                <th scope="col">{t('admin.code')}</th>
                <th scope="col">{t('admin.role')}</th>
                <th scope="col">{t('admin.permissions')}</th>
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
