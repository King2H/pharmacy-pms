import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { useSettings } from './queries.js';

/** What is in force at the signed-in branch. */
export function SettingsPage() {
  const { t } = useTranslation();
  const settings = useSettings();
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('admin.settingsTitle')}</h1>
      <QueryState query={settings}>
        {(data) => (
          <table>
            <thead>
              <tr>
                <th scope="col">{t('admin.key')}</th>
                <th scope="col">{t('admin.details')}</th>
                <th scope="col">{t('admin.value')}</th>
              </tr>
            </thead>
            <tbody>
              {data.definitions.map((definition) => (
                <tr key={definition.key}>
                  <td>
                    <code>{definition.key}</code>
                  </td>
                  <td>{definition.description}</td>
                  <td>
                    <code>{JSON.stringify(data.effective[definition.key])}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>
    </section>
  );
}
