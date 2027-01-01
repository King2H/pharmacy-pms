import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ButtonLink, EmptyState, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('openingStock.listTitle')}</span>}
          description={t('openingStock.explain')}
          actions={
            permissions.includes('inventory.adjust') && (
              <ButtonLink variant="primary" to="/opening-stock/import">
                {t('openingStock.load')}
              </ButtonLink>
            )
          }
        />
        <QueryState query={documents}>
          {(list) =>
            list.length === 0 ? (
              <EmptyState message={t('openingStock.noneYet')} />
            ) : (
              <Table label={t('openingStock.listTitle')}>
                <thead>
                  <tr>
                    <Th>{t('openingStock.number')}</Th>
                    <Th>{t('openingStock.businessDate')}</Th>
                    <Th numeric>{t('openingStock.lines')}</Th>
                    <Th>{t('openingStock.file')}</Th>
                    <Th>{t('openingStock.postedAt')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((doc) => (
                    <tr key={doc.id}>
                      <Td>{doc.number}</Td>
                      <Td>
                        <DateText value={doc.businessDate} />
                      </Td>
                      <Td numeric>{doc.lines}</Td>
                      <Td>{doc.fileName ?? t('common.none')}</Td>
                      <Td>
                        <DateText value={doc.postedAt} dateTime />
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
