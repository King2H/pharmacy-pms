import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/index.js';
import { useOpeningStock } from './queries.js';

/**
 * Opening stock (#51, G31): the documents that brought the branch's existing stock in at go-live. Posted
 * documents never change; a mistake is put right with a stock adjustment.
 */
export function OpeningStockPage() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const documents = useOpeningStock();
  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('openingStock.listTitle')}</h1>
        {permissions.includes('inventory.adjust') && (
          <Link className="button primary" to="/opening-stock/import">
            {t('openingStock.load')}
          </Link>
        )}
      </div>
      <p>{t('openingStock.explain')}</p>
      <QueryState query={documents}>
        {(list) =>
          list.length === 0 ? (
            <p className="muted">{t('openingStock.noneYet')}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('openingStock.number')}</th>
                  <th scope="col">{t('openingStock.businessDate')}</th>
                  <th scope="col">{t('openingStock.lines')}</th>
                  <th scope="col">{t('openingStock.file')}</th>
                  <th scope="col">{t('openingStock.postedAt')}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((doc) => (
                  <tr key={doc.id}>
                    <td>{doc.number}</td>
                    <td>
                      <DateText value={doc.businessDate} />
                    </td>
                    <td>{doc.lines}</td>
                    <td>{doc.fileName ?? t('common.none')}</td>
                    <td>
                      <DateText value={doc.postedAt} dateTime />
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
