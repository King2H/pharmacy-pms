import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { useSettings } from './queries.js';

/** What is in force at the signed-in branch. */
export function SettingsPage() {
  const { t } = useTranslation();
  const settings = useSettings();
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('admin.settingsTitle')}</span>} />
        <QueryState query={settings}>
          {(data) => (
            <Table label={t('admin.settingsTitle')}>
              <thead>
                <tr>
                  <Th>{t('admin.key')}</Th>
                  <Th>{t('admin.details')}</Th>
                  <Th>{t('admin.value')}</Th>
                </tr>
              </thead>
              <tbody>
                {data.definitions.map((definition) => (
                  <tr key={definition.key}>
                    <Td>
                      <code>{definition.key}</code>
                    </Td>
                    <Td>{definition.description}</Td>
                    <Td>
                      <code>{JSON.stringify(data.effective[definition.key])}</code>
                    </Td>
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
