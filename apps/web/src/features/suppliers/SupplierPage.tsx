import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/index.js';
import { useSupplier } from './queries.js';

/** One supplier, as purchasing and finance see it; purchasing can edit it from here. */
export function SupplierPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { permissions } = useSignedIn();
  const supplier = useSupplier(id);
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/suppliers">{t('suppliers.backToList')}</Link>
      </p>
      <QueryState query={supplier}>
        {(s) => {
          const none = t('common.none');
          const rows: [string, string][] = [
            [t('suppliers.code'), s.code],
            [t('suppliers.tin'), s.tin ?? none],
            [t('suppliers.licenceNo'), s.licenceNo ?? none],
            [t('suppliers.contactName'), s.contactName ?? none],
            [t('suppliers.phone'), s.phone ?? none],
            [t('suppliers.email'), s.email ?? none],
            [t('suppliers.address'), s.address ?? none],
            [t('suppliers.paymentTerms'), t('suppliers.terms', { count: s.paymentTermsDays })],
            [t('suppliers.notes'), s.notes ?? none],
            [t('admin.active'), s.isActive ? t('common.yes') : t('common.no')],
          ];
          return (
            <>
              <div className="page-head">
                <h1 id="page-title">{s.name}</h1>
                {permissions.includes('purchasing.manage') && (
                  <Link className="button" to={`/suppliers/${s.id}/edit`}>
                    {t('suppliers.edit')}
                  </Link>
                )}
              </div>
              <dl className="details">
                {rows.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </>
          );
        }}
      </QueryState>
    </section>
  );
}
