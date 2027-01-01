import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { ButtonLink, DetailList, PageContainer, PageHeader } from '../../components/ui/index.js';
import { useSignedIn } from '../auth/index.js';
import { useSupplier } from './queries.js';

/** One supplier, as purchasing and finance see it; purchasing can edit it from here. */
export function SupplierPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { permissions } = useSignedIn();
  const supplier = useSupplier(id);
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <QueryState query={supplier}>
          {(s) => {
            const none = t('common.none');
            return (
              <>
                <PageHeader
                  back={{ to: '/suppliers', label: t('suppliers.backToList') }}
                  title={<span id="page-title">{s.name}</span>}
                  actions={
                    permissions.includes('purchasing.manage') && (
                      <ButtonLink to={`/suppliers/${s.id}/edit`}>{t('suppliers.edit')}</ButtonLink>
                    )
                  }
                />
                <DetailList
                  items={[
                    { label: t('suppliers.code'), value: s.code },
                    { label: t('suppliers.tin'), value: s.tin ?? none },
                    { label: t('suppliers.licenceNo'), value: s.licenceNo ?? none },
                    { label: t('suppliers.contactName'), value: s.contactName ?? none },
                    { label: t('suppliers.phone'), value: s.phone ?? none },
                    { label: t('suppliers.email'), value: s.email ?? none },
                    { label: t('suppliers.address'), value: s.address ?? none },
                    {
                      label: t('suppliers.paymentTerms'),
                      value: t('suppliers.terms', { count: s.paymentTermsDays }),
                    },
                    { label: t('suppliers.notes'), value: s.notes ?? none },
                    { label: t('admin.active'), value: s.isActive ? t('common.yes') : t('common.no') },
                  ]}
                />
              </>
            );
          }}
        </QueryState>
      </section>
    </PageContainer>
  );
}
