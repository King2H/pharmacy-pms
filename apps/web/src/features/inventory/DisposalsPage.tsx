import { Money, type DisposalQuery } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/index.js';
import { useDisposals } from './queries.js';

const QUERY: Partial<DisposalQuery> = { page: 1, pageSize: 50 };

/** The branch's disposals (#68), newest first; values only for those who see costs. */
export function DisposalsPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const disposals = useDisposals(QUERY);
  const language = i18n.language === 'am' ? 'am' : 'en';
  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('disposals.title')}</h1>
        {permissions.includes('inventory.dispose') && (
          <Link className="button primary" to="/disposals/new">
            {t('disposals.add')}
          </Link>
        )}
      </div>
      <p className="muted">{t('disposals.explain')}</p>
      <QueryState query={disposals}>
        {({ disposals: list, total }) =>
          list.length === 0 ? (
            <p className="muted">{t('disposals.none')}</p>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('disposals.number')}</th>
                    <th scope="col">{t('disposals.disposedOn')}</th>
                    <th scope="col">{t('disposals.method')}</th>
                    <th scope="col">{t('disposals.authorityReference')}</th>
                    <th scope="col" className="number">
                      {t('disposals.baseUnits')}
                    </th>
                    <th scope="col" className="number">
                      {t('disposals.value')}
                    </th>
                    <th scope="col">{t('disposals.createdBy')}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((disposal) => (
                    <tr key={disposal.id}>
                      <td>
                        <Link to={`/disposals/${disposal.id}`}>{disposal.number}</Link>
                      </td>
                      <td>
                        <DateText value={disposal.disposedOn} />
                      </td>
                      <td>{t(`disposals.methods.${disposal.method}`)}</td>
                      <td>{disposal.authorityReference ?? t('common.none')}</td>
                      <td className="number">{disposal.quantity}</td>
                      <td className="number">
                        {disposal.value === null ? '—' : Money.of(disposal.value).format(language)}
                      </td>
                      <td>{disposal.createdBy ?? t('common.none')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {total > list.length && <p className="muted">{t('disposals.showing', { shown: list.length, total })}</p>}
            </>
          )
        }
      </QueryState>
    </section>
  );
}
