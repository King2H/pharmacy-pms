import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/index.js';
import { useRecalls } from './queries.js';

/** Batch recalls (#64), newest first. */
export function RecallsPage() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const [page] = useState(1);
  const recalls = useRecalls({ page, pageSize: 50 });
  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('recalls.title')}</h1>
        {permissions.includes('batches.block') && (
          <Link className="button primary" to="/recalls/new">
            {t('recalls.add')}
          </Link>
        )}
      </div>
      <p className="muted">{t('recalls.explain')}</p>
      <QueryState query={recalls}>
        {({ recalls: list, total }) =>
          list.length === 0 ? (
            <p className="muted">{t('recalls.none')}</p>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('recalls.number')}</th>
                    <th scope="col">{t('recalls.date')}</th>
                    <th scope="col">{t('recalls.product')}</th>
                    <th scope="col">{t('recalls.reference')}</th>
                    <th scope="col">{t('recalls.batches')}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((recall) => (
                    <tr key={recall.id}>
                      <td>
                        <Link to={`/recalls/${recall.id}`}>{recall.number}</Link>
                      </td>
                      <td>
                        <DateText value={recall.createdAt.slice(0, 10)} />
                      </td>
                      <td>
                        {recall.product.brandName} ({recall.product.internalCode})
                      </td>
                      <td>{recall.reference}</td>
                      <td>{recall.batches}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {total > list.length && <p className="muted">{t('transfers.showing', { shown: list.length, total })}</p>}
            </>
          )
        }
      </QueryState>
    </section>
  );
}
