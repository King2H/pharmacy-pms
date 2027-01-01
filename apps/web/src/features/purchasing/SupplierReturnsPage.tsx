import { Money, type SupplierReturnQuery } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ButtonLink, EmptyState, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import { useSignedIn } from '../auth/index.js';
import { useSupplierReturns } from './queries.js';

const QUERY: Partial<SupplierReturnQuery> = { page: 1, pageSize: 50 };

/** The branch's returns to suppliers (#68), newest first; money only for those who see costs. */
export function SupplierReturnsPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const returns = useSupplierReturns(QUERY);
  const language = i18n.language === 'am' ? 'am' : 'en';
  const money = (value: string | null) => (value === null ? '—' : Money.of(value).format(language));
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('supplierReturns.title')}</span>}
          description={t('supplierReturns.explain')}
          actions={
            permissions.includes('purchasing.manage') && (
              <ButtonLink variant="primary" to="/supplier-returns/new">
                {t('supplierReturns.add')}
              </ButtonLink>
            )
          }
        />
        <QueryState query={returns}>
          {({ returns: list, total }) =>
            list.length === 0 ? (
              <EmptyState message={t('supplierReturns.none')} />
            ) : (
              <>
                <Table label={t('supplierReturns.title')}>
                  <thead>
                    <tr>
                      <Th>{t('supplierReturns.number')}</Th>
                      <Th>{t('supplierReturns.date')}</Th>
                      <Th>{t('supplierReturns.supplier')}</Th>
                      <Th>{t('supplierReturns.reason')}</Th>
                      <Th numeric>{t('supplierReturns.baseUnits')}</Th>
                      <Th numeric>{t('supplierReturns.creditDue')}</Th>
                      <Th numeric>{t('supplierReturns.credited')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((row) => (
                      <tr key={row.id}>
                        <Td>
                          <Link to={`/supplier-returns/${row.id}`} className={textLink}>
                            {row.number}
                          </Link>
                        </Td>
                        <Td>
                          <DateText value={row.businessDate} />
                        </Td>
                        <Td>{row.supplier.name}</Td>
                        <Td>{t(`supplierReturns.reasons.${row.reason}`)}</Td>
                        <Td numeric>{row.quantity}</Td>
                        <Td numeric>{money(row.creditDue)}</Td>
                        <Td numeric>{money(row.credited)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                {total > list.length && (
                  <p className="mt-0 mb-4 text-body text-text-muted">
                    {t('supplierReturns.showing', { shown: list.length, total })}
                  </p>
                )}
              </>
            )
          }
        </QueryState>
      </section>
    </PageContainer>
  );
}
